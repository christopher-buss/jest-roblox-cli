// Modeled on upstream Luau CLI/src/Ast.cpp.
#include "Luau/Ast.h"
#include "Luau/AstJsonEncoder.h"
#include "Luau/Common.h"
#include "Luau/Cst.h"
#include "Luau/ParseOptions.h"
#include "Luau/ParseResult.h"
#include "Luau/Parser.h"

#include <algorithm>
#include <cstdlib>
#include <cstring>
#include <exception>
#include <optional>
#include <string>
#include <unordered_map>
#include <vector>

LUAU_FASTFLAGVARIABLE(LuauExperimentalIfLocalAnalysis)
LUAU_FASTFLAGVARIABLE(LuauExperimentalWhileLocalAnalysis)

static bool flagsInitialized = false;

// Force-enables every Luau* bool FFlag, as upstream CLI/src/Ast.cpp does.
static void initFlags()
{
    if (flagsInitialized)
        return;
    for (Luau::FValue<bool>* flag = Luau::FValue<bool>::list; flag; flag = flag->next)
        if (strncmp(flag->name, "Luau", 4) == 0)
            flag->value = true;
    flagsInitialized = true;
}

static const char PARSE_ERROR_MARKER = '\x01';
static const char DEFECT_MARKER = '\x02';

static bool cstFaultArmed = false;

namespace
{

struct CstWriter
{
    std::string out;
    std::vector<bool> needComma;
    const Luau::CstNodeMap& cst;
    std::unordered_map<Luau::AstLocal*, unsigned> bindings;
    std::string failure;
    const char* src;
    size_t len;
    std::vector<size_t> lineStarts;
    Luau::Position lastEnd{0, 0};

    CstWriter(const Luau::CstNodeMap& cst, const char* src, size_t len)
        : cst(cst)
        , src(src)
        , len(len)
    {
        lineStarts.reserve(len / 32 + 1);
        lineStarts.push_back(0);
        for (size_t i = 0; i < len; i++)
            if (src[i] == '\n')
                lineStarts.push_back(i + 1);
    }

    bool failed() const
    {
        return !failure.empty();
    }

    void fail(const std::string& message)
    {
        if (!failed())
            failure = message;
    }

    void sep()
    {
        if (failed())
            return;
        if (needComma.empty())
        {
            if (!out.empty())
                fail("cst writer: second value outside a container");
            return;
        }
        if (needComma.back())
            out.push_back(',');
        needComma.back() = true;
    }

    void close(char delimiter)
    {
        if (failed())
            return;
        if (needComma.empty())
        {
            fail("cst writer: close without a matching open");
            return;
        }
        out.push_back(delimiter);
        needComma.pop_back();
    }

    void open(char delimiter)
    {
        sep();
        if (failed())
            return;
        out.push_back(delimiter);
        needComma.push_back(false);
    }

    void openObj()
    {
        open('{');
    }

    void closeObj()
    {
        close('}');
    }

    void openArr()
    {
        open('[');
    }

    void closeArr()
    {
        close(']');
    }

    void key(const char* name)
    {
        sep();
        if (failed())
            return;
        out.push_back('"');
        out += name;
        out += "\":";
        needComma.back() = false;
    }

    void str(const char* text)
    {
        sep();
        if (failed())
            return;
        out.push_back('"');
        out += text;
        out.push_back('"');
    }

    void num(unsigned value)
    {
        sep();
        if (failed())
            return;
        out += std::to_string(value);
    }

    static bool has(Luau::Position position)
    {
        return position != Luau::Position::missing();
    }

    static Luau::Position after(Luau::Position begin, size_t length)
    {
        return Luau::Position{begin.line, begin.column + unsigned(length)};
    }

    void span(Luau::Position begin, Luau::Position end)
    {
        if (failed())
            return;
        if (end < begin)
        {
            fail("cst writer: inverted span at line " + std::to_string(begin.line + 1));
            return;
        }
        sep();
        out.push_back('[');
        out += std::to_string(begin.line);
        out.push_back(',');
        out += std::to_string(begin.column);
        out.push_back(',');
        out += std::to_string(end.line);
        out.push_back(',');
        out += std::to_string(end.column);
        out.push_back(']');
    }

    void span(Luau::Location location)
    {
        span(location.begin, location.end);
    }

    size_t offsetOf(Luau::Position position)
    {
        if (position.line >= lineStarts.size())
        {
            fail("cst writer: position past the end of the file");
            return len;
        }
        return lineStarts[position.line] + position.column;
    }

    Luau::Position positionOf(size_t offset)
    {
        size_t line = size_t(std::upper_bound(lineStarts.begin(), lineStarts.end(), offset) - lineStarts.begin()) - 1;
        return Luau::Position{unsigned(line), unsigned(offset - lineStarts[line])};
    }

    size_t skipTrivia(size_t offset)
    {
        while (offset < len)
        {
            char c = src[offset];
            if (c == ' ' || c == '\t' || c == '\r' || c == '\n' || c == '\f' || c == '\v')
            {
                offset++;
                continue;
            }
            if (c != '-' || offset + 1 >= len || src[offset + 1] != '-')
                break;
            offset += 2;
            size_t probe = offset;
            if (probe < len && src[probe] == '[')
            {
                probe++;
                size_t level = 0;
                while (probe < len && src[probe] == '=')
                {
                    probe++;
                    level++;
                }
                if (probe < len && src[probe] == '[')
                {
                    offset = closeLongBracket(probe + 1, level);
                    continue;
                }
            }
            // https://github.com/luau-lang/luau/blob/0.750/Ast/src/Lexer.cpp#L475-L500
            while (offset < len && src[offset] != '\r' && src[offset] != '\n')
                offset++;
        }
        return offset;
    }

    size_t closeLongBracket(size_t offset, size_t level)
    {
        while (offset < len)
        {
            if (src[offset] != ']')
            {
                offset++;
                continue;
            }
            size_t probe = offset + 1;
            size_t equals = 0;
            while (probe < len && src[probe] == '=')
            {
                probe++;
                equals++;
            }
            if (equals == level && probe < len && src[probe] == ']')
                return probe + 1;
            offset++;
        }
        return len;
    }

    size_t nextOffset()
    {
        return skipTrivia(offsetOf(lastEnd));
    }

    Luau::Position peek()
    {
        return positionOf(nextOffset());
    }

    char peekByte()
    {
        size_t offset = nextOffset();
        return offset < len ? src[offset] : '\0';
    }

    char byteAt(Luau::Position position)
    {
        size_t offset = offsetOf(position);
        return offset < len ? src[offset] : '\0';
    }

    Luau::Position find(const char* text)
    {
        size_t offset = nextOffset();
        size_t length = strlen(text);
        if (failed())
            return Luau::Position::missing();
        if (len - offset < length || memcmp(src + offset, text, length) != 0)
        {
            fail(std::string("cst writer: expected '") + text + "' at line " + std::to_string(positionOf(offset).line + 1));
            return Luau::Position::missing();
        }
        return positionOf(offset);
    }

    void tokenValue(Luau::Position begin, Luau::Position end)
    {
        span(begin, end);
        lastEnd = end;
    }

    void token(const char* name, Luau::Position begin, Luau::Position end)
    {
        key(name);
        tokenValue(begin, end);
    }

    void tok(const char* name, Luau::Position begin, size_t length)
    {
        if (failed())
            return;
        if (!has(begin))
        {
            fail(std::string("cst writer: missing position for token '") + name + "'");
            return;
        }
        token(name, begin, positionOf(offsetOf(begin) + length));
    }

    void keyword(const char* name, Luau::Position begin, const char* text)
    {
        tok(name, begin, strlen(text));
    }

    void seek(const char* name, const char* text)
    {
        Luau::Position begin = find(text);
        if (has(begin))
            keyword(name, begin, text);
    }

    void keywordAt(const char* name, Luau::Position begin, const char* text)
    {
        if (has(begin))
            keyword(name, begin, text);
        else
            seek(name, text);
    }

    void tokLoc(const char* name, Luau::Location location)
    {
        token(name, location.begin, location.end);
    }

    void tokEnd(const char* name, Luau::Location location, size_t length)
    {
        if (failed())
            return;
        if (location.end.column < length)
        {
            fail(std::string("cst writer: closing token '") + name + "' underflows its line");
            return;
        }
        token(name, Luau::Position{location.end.line, location.end.column - unsigned(length)}, location.end);
    }

    template<typename T>
    T* tryCstOf(Luau::AstNode* node)
    {
        Luau::CstNode* const* found = cst.find(node);
        return found ? (*found)->as<T>() : nullptr;
    }

    template<typename T>
    T* cstOf(Luau::AstNode* node, const char* kind)
    {
        T* data = tryCstOf<T>(node);
        if (!data)
            fail(std::string("cst writer: missing CST data for ") + kind + " at line " + std::to_string(node->location.begin.line + 1));
        return data;
    }

    void begin(const char* type, Luau::Location location)
    {
        openObj();
        key("type");
        str(type);
        key("location");
        span(location);
    }

    Luau::Position begin(const char* type)
    {
        openObj();
        key("type");
        str(type);
        return peek();
    }

    void end(Luau::Position start)
    {
        key("location");
        span(start, lastEnd);
        closeObj();
    }

    unsigned binding(Luau::AstLocal* local)
    {
        auto found = bindings.find(local);
        if (found != bindings.end())
            return found->second;
        unsigned id = unsigned(bindings.size()) + 1;
        bindings[local] = id;
        return id;
    }

    void nameRef(Luau::AstLocal* local, const char* name, Luau::Position position)
    {
        Luau::Location location{position, after(position, strlen(name))};
        if (local)
        {
            begin("LocalRef", location);
            key("binding");
            num(binding(local));
        }
        else
            begin("Global", location);
        tokLoc("name", location);
        closeObj();
    }

    void type(Luau::AstType* node)
    {
        if (failed())
            return;
        if (auto n = node->as<Luau::AstTypeReference>())
            typeReference(n);
        else if (auto n = node->as<Luau::AstTypeTable>())
            typeTable(n);
        else if (auto n = node->as<Luau::AstTypeFunction>())
            typeFunction(n);
        else if (auto n = node->as<Luau::AstTypeTypeof>())
        {
            Luau::CstTypeTypeof* data = cstOf<Luau::CstTypeTypeof>(n, "typeof");
            if (!data)
                return;
            Luau::Position start = begin("TypeTypeof");
            keyword("keyword", n->location.begin, "typeof");
            keywordAt("open", data->openPosition, "(");
            key("expr");
            expr(n->expr);
            keywordAt("close", data->closePosition, ")");
            end(start);
        }
        else if (auto n = node->as<Luau::AstTypeOptional>())
        {
            Luau::Position start = begin("TypeOptional");
            tokLoc("token", n->location);
            end(start);
        }
        else if (auto n = node->as<Luau::AstTypeUnion>())
        {
            if (auto data = cstOf<Luau::CstTypeUnion>(n, "union"))
            {
                Luau::Position start = begin("TypeUnion");
                composite(start, n->types, data->leadingPosition, data->separatorPositions);
            }
        }
        else if (auto n = node->as<Luau::AstTypeIntersection>())
        {
            if (auto data = cstOf<Luau::CstTypeIntersection>(n, "intersection"))
            {
                Luau::Position start = begin("TypeIntersection");
                composite(start, n->types, data->leadingPosition, data->separatorPositions);
            }
        }
        else if (auto n = node->as<Luau::AstTypeSingletonBool>())
        {
            Luau::Position start = begin("TypeSingletonBool");
            tokLoc("token", n->location);
            end(start);
        }
        else if (auto n = node->as<Luau::AstTypeSingletonString>())
        {
            Luau::Position start = begin("TypeSingletonString");
            tokLoc("token", n->location);
            end(start);
        }
        else if (auto n = node->as<Luau::AstTypeGroup>())
        {
            Luau::CstTypeGroup* data = cstOf<Luau::CstTypeGroup>(n, "type group");
            if (!data)
                return;
            Luau::Position start = begin("TypeGroup");
            seek("open", "(");
            key("inner");
            type(n->type);
            keywordAt("close", data->closePosition, ")");
            end(start);
        }
        else
            fail("cst writer: unmodelled type at line " + std::to_string(node->location.begin.line + 1));
    }

    void typeReference(Luau::AstTypeReference* n)
    {
        Luau::CstTypeReference* data = nullptr;
        if (n->prefix || n->hasParameterList)
        {
            data = cstOf<Luau::CstTypeReference>(n, "type reference");
            if (!data)
                return;
        }
        Luau::Position start = begin("TypeReference");
        if (n->prefix)
        {
            if (!n->prefixLocation)
            {
                fail("cst writer: type prefix without a location at line " + std::to_string(n->location.begin.line + 1));
                return;
            }
            key("prefix");
            nameRef(n->prefixLocal, n->prefix->value, n->prefixLocation->begin);
            keywordAt("dot", data->prefixPointPosition, ".");
        }
        tok("name", n->nameLocation.begin, strlen(n->name.value));
        if (n->hasParameterList)
        {
            keywordAt("open", data->openParametersPosition, "<");
            punctuated("arguments", n->parameters.size, data->parametersCommaPositions, ",", [&](size_t i) {
                typeOrPack(n->parameters.data[i]);
            });
            keywordAt("close", data->closeParametersPosition, ">");
        }
        end(start);
    }

    void access(Luau::AstTableAccess access, std::optional<Luau::Location> location)
    {
        if (access == Luau::AstTableAccess::ReadWrite)
            return;
        const char* text = access == Luau::AstTableAccess::Read ? "read" : "write";
        keywordAt("access", location ? location->begin : Luau::Position::missing(), text);
    }

    static size_t stringLength(const Luau::CstExprConstantString* info)
    {
        if (info->quoteStyle == Luau::CstExprConstantString::QuoteStyle::QuotedRaw)
            return info->sourceString.size + 4 + 2 * info->blockDepth;
        return info->sourceString.size + 2;
    }

    struct MemberDelimiters
    {
        Luau::Position open = Luau::Position::missing();
        Luau::Position close = Luau::Position::missing();
        Luau::Position colon = Luau::Position::missing();
        Luau::Position separator = Luau::Position::missing();
    };

    void indexerMember(const Luau::AstTableIndexer* indexer, const MemberDelimiters& at)
    {
        Luau::Position start = begin("TypeTableItem");
        access(indexer->access, indexer->accessLocation);
        keywordAt("open", at.open, "[");
        key("key");
        type(indexer->indexType);
        keywordAt("close", at.close, "]");
        keywordAt("colon", at.colon, ":");
        key("value");
        type(indexer->resultType);
        if (has(at.separator))
            tok("separator", at.separator, 1);
        end(start);
    }

    void propertyMember(Luau::AstTableAccess propAccess, std::optional<Luau::Location> accessLocation, bool bracketed, Luau::Location name, Luau::AstType* value, const MemberDelimiters& at)
    {
        Luau::Position start = begin("TypeTableItem");
        access(propAccess, accessLocation);
        if (bracketed)
            keywordAt("open", at.open, "[");
        tokLoc("name", name);
        if (bracketed)
            keywordAt("close", at.close, "]");
        keywordAt("colon", at.colon, ":");
        key("value");
        type(value);
        if (has(at.separator))
            tok("separator", at.separator, 1);
        end(start);
    }

    void typeTable(Luau::AstTypeTable* n)
    {
        Luau::CstTypeTable* data = cstOf<Luau::CstTypeTable>(n, "table type");
        if (!data)
            return;
        Luau::Position start = begin("TypeTable");
        tok("open", n->location.begin, 1);
        key("items");
        openArr();
        if (data->isArray)
        {
            if (!n->indexer)
            {
                fail("cst writer: array type without an indexer at line " + std::to_string(n->location.begin.line + 1));
                return;
            }
            Luau::Position itemStart = begin("TypeTableItem");
            access(n->indexer->access, n->indexer->accessLocation);
            key("value");
            type(n->indexer->resultType);
            end(itemStart);
        }
        else
        {
            size_t propIndex = 0;
            for (size_t i = 0; i < data->items.size && !failed(); i++)
            {
                const Luau::CstTypeTable::Item& item = data->items.data[i];
                MemberDelimiters at;
                at.open = item.indexerOpenPosition;
                at.close = item.indexerClosePosition;
                at.colon = item.colonPosition;
                if (item.separator != Luau::CstExprTable::Separator::Missing)
                    at.separator = item.separatorPosition;
                if (item.kind == Luau::CstTypeTable::Item::Kind::Indexer)
                {
                    if (!n->indexer)
                    {
                        fail("cst writer: indexer item without an indexer at line " + std::to_string(n->location.begin.line + 1));
                        return;
                    }
                    indexerMember(n->indexer, at);
                    continue;
                }
                if (propIndex >= n->props.size)
                {
                    fail("cst writer: table type item count mismatch at line " + std::to_string(n->location.begin.line + 1));
                    return;
                }
                const Luau::AstTableProp& prop = n->props.data[propIndex++];
                bool bracketed = item.kind == Luau::CstTypeTable::Item::Kind::StringProperty;
                Luau::Location name = bracketed
                                          ? Luau::Location{item.stringPosition, positionOf(offsetOf(item.stringPosition) + stringLength(item.stringInfo))}
                                          : Luau::Location{prop.location.begin, after(prop.location.begin, strlen(prop.name.value))};
                propertyMember(prop.access, prop.accessLocation, bracketed, name, prop.type, at);
            }
        }
        closeArr();
        tokEnd("close", n->location, 1);
        end(start);
    }

    void functionTypeArgument(const Luau::AstArgumentName* name, Luau::Position colon, Luau::AstType* annotation)
    {
        Luau::Position start = begin("FunctionTypeArgument");
        if (name)
            tok("name", name->second.begin, strlen(name->first.value));
        if (annotation)
        {
            if (name)
                keywordAt("colon", colon, ":");
            key("annotation");
            type(annotation);
        }
        end(start);
    }

    void functionTypeArguments(
        const Luau::AstTypeList& list,
        Luau::AstArray<std::optional<Luau::AstArgumentName>> names,
        Luau::AstArray<Luau::Position> colons,
        Luau::AstArray<Luau::Position> commas
    )
    {
        punctuated("parameters", list.types.size, commas, ",", [&](size_t i) {
            const Luau::AstArgumentName* name = i < names.size && names.data[i] ? &*names.data[i] : nullptr;
            functionTypeArgument(name, i < colons.size ? colons.data[i] : Luau::Position::missing(), list.types.data[i]);
        });
        if (list.tailType)
        {
            key("tail");
            typePack(list.tailType);
        }
    }

    void varargTail(Luau::Position vararg, Luau::Position colon, Luau::AstTypePack* annotation)
    {
        keywordAt("vararg", vararg, "...");
        if (annotation)
        {
            keywordAt("varargColon", colon, ":");
            key("varargAnnotation");
            typePack(annotation);
        }
    }

    void returnAnnotation(Luau::Position colon, Luau::AstTypePack* pack)
    {
        keywordAt("returnColon", colon, ":");
        key("returnType");
        typePack(pack);
    }

    void typeFunction(Luau::AstTypeFunction* n)
    {
        Luau::CstTypeFunction* data = cstOf<Luau::CstTypeFunction>(n, "function type");
        if (!data)
            return;
        Luau::Position start = begin("TypeFunction");
        attrs(n->attributes, {});
        generics(n->generics, n->genericPacks, data->openGenericsPosition, data->genericsCommaPositions, data->closeGenericsPosition);
        keywordAt("open", data->openArgsPosition, "(");
        functionTypeArguments(n->argTypes, n->argNames, data->argumentNameColonPositions, data->argumentsCommaPositions);
        keywordAt("close", data->closeArgsPosition, ")");
        keywordAt("arrow", data->returnArrowPosition, "->");
        key("returnType");
        typePack(n->returnTypes);
        end(start);
    }

    void composite(Luau::Position start, Luau::AstArray<Luau::AstType*> types, Luau::Position leading, Luau::AstArray<Luau::Position> separators)
    {
        key("items");
        openArr();
        size_t separatorIndex = 0;
        for (size_t i = 0; i < types.size && !failed(); i++)
        {
            openObj();
            if (i == 0)
            {
                if (has(leading))
                    tok("separator", leading, 1);
            }
            else if (!types.data[i]->is<Luau::AstTypeOptional>())
            {
                if (separatorIndex >= separators.size)
                {
                    fail("cst writer: composite type separator count mismatch at line " + std::to_string(types.data[i]->location.begin.line + 1));
                    return;
                }
                tok("separator", separators.data[separatorIndex++], 1);
            }
            key("node");
            type(types.data[i]);
            closeObj();
        }
        closeArr();
        end(start);
    }

    void typePack(Luau::AstTypePack* node)
    {
        if (failed())
            return;
        if (auto n = node->as<Luau::AstTypePackExplicit>())
        {
            Luau::CstTypePackExplicit* data = cstOf<Luau::CstTypePackExplicit>(n, "explicit type pack");
            if (!data)
                return;
            bool parens = has(data->openParenthesesPosition) || (n->typeList.types.size == 1 && n->typeList.tailType);
            Luau::Position start = begin("TypePackExplicit");
            if (parens)
                keywordAt("open", data->openParenthesesPosition, "(");
            punctuated(
                "items",
                n->typeList.types.size,
                data->commaPositions,
                ",",
                [&](size_t i) {
                    type(n->typeList.types.data[i]);
                },
                n->typeList.tailType != nullptr
            );
            if (n->typeList.tailType)
            {
                key("tail");
                typePack(n->typeList.tailType);
            }
            if (parens)
                keywordAt("close", data->closeParenthesesPosition, ")");
            end(start);
        }
        else if (auto n = node->as<Luau::AstTypePackVariadic>())
        {
            Luau::Position start = begin("TypePackVariadic");
            if (peekByte() == '.')
                seek("ellipsis", "...");
            key("inner");
            type(n->variadicType);
            end(start);
        }
        else if (auto n = node->as<Luau::AstTypePackGeneric>())
        {
            Luau::CstTypePackGeneric* data = cstOf<Luau::CstTypePackGeneric>(n, "generic type pack");
            if (!data)
                return;
            Luau::Position start = begin("TypePackGeneric");
            tok("name", n->location.begin, strlen(n->genericName.value));
            keywordAt("ellipsis", data->ellipsisPosition, "...");
            end(start);
        }
        else
            fail("cst writer: unmodelled type pack at line " + std::to_string(node->location.begin.line + 1));
    }

    void typeOrPack(const Luau::AstTypeOrPack& node)
    {
        if (node.type)
            type(node.type);
        else if (node.typePack)
            typePack(node.typePack);
        else
            fail("cst writer: empty type argument");
    }

    void generic(Luau::AstGenericType* node)
    {
        Luau::CstGenericType* data = cstOf<Luau::CstGenericType>(node, "generic type");
        if (!data)
            return;
        Luau::Position start = begin("GenericType");
        tok("name", node->location.begin, strlen(node->name.value));
        if (node->defaultValue)
        {
            keywordAt("equals", data->defaultEqualsPosition, "=");
            key("default");
            type(node->defaultValue);
        }
        end(start);
    }

    void genericPack(Luau::AstGenericTypePack* node)
    {
        Luau::CstGenericTypePack* data = cstOf<Luau::CstGenericTypePack>(node, "generic type pack");
        if (!data)
            return;
        Luau::Position start = begin("GenericTypePack");
        tok("name", node->location.begin, strlen(node->name.value));
        keywordAt("ellipsis", data->ellipsisPosition, "...");
        if (node->defaultValue)
        {
            keywordAt("equals", data->defaultEqualsPosition, "=");
            key("default");
            typePack(node->defaultValue);
        }
        end(start);
    }

    template<typename F>
    void punctuated(const char* name, size_t count, Luau::AstArray<Luau::Position> separators, const char* separator, F each, bool trailing = false)
    {
        key(name);
        openArr();
        for (size_t i = 0; i < count && !failed(); i++)
        {
            openObj();
            key("node");
            each(i);
            if (i < separators.size)
            {
                if (has(separators.data[i]))
                    keyword("separator", separators.data[i], separator);
            }
            else if (separators.size == 0 && (i + 1 < count || trailing))
                seek("separator", separator);
            closeObj();
        }
        closeArr();
    }

    void exprs(const char* name, Luau::AstArray<Luau::AstExpr*> list, Luau::AstArray<Luau::Position> commas)
    {
        punctuated(name, list.size, commas, ",", [&](size_t i) {
            expr(list.data[i]);
        });
    }

    void conditionLocal(Luau::AstLocal* local, const std::optional<Luau::Location>& keywordLocation,
        const std::optional<Luau::Location>& equalsLocation, Luau::Position colon)
    {
        if (!local)
            return;
        if (!keywordLocation || !equalsLocation)
        {
            fail("cst writer: conditional local without keyword or '=' at line " + std::to_string(local->location.begin.line + 1));
            return;
        }
        keyword("localKeyword", keywordLocation->begin, local->isConst ? "const" : "local");
        key("local");
        localDecl(local, colon);
        tok("equals", equalsLocation->begin, 1);
    }

    Luau::Position ifStatColon(Luau::AstStatIf* n)
    {
        if (!n->conditionLocal || !n->conditionLocal->annotation)
            return Luau::Position::missing();
        Luau::CstStatIf* data = cstOf<Luau::CstStatIf>(n, "if local");
        return data ? data->annotationColonPosition : Luau::Position::missing();
    }

    Luau::Position whileStatColon(Luau::AstStatWhile* n)
    {
        if (!n->conditionLocal || !n->conditionLocal->annotation)
            return Luau::Position::missing();
        Luau::CstStatWhile* data = cstOf<Luau::CstStatWhile>(n, "while local");
        return data ? data->annotationColonPosition : Luau::Position::missing();
    }

    void localDecl(Luau::AstLocal* local, Luau::Position colon)
    {
        begin("LocalDecl", local->location);
        key("binding");
        num(binding(local));
        tok("name", local->location.begin, strlen(local->name.value));
        if (local->annotation)
        {
            tok("colon", colon, 1);
            key("annotation");
            type(local->annotation);
        }
        closeObj();
    }

    void locals(
        const char* name,
        Luau::AstArray<Luau::AstLocal*> list,
        Luau::AstArray<Luau::Position> commas,
        Luau::AstArray<Luau::Position> colons
    )
    {
        punctuated(name, list.size, commas, ",", [&](size_t i) {
            localDecl(list.data[i], i < colons.size ? colons.data[i] : Luau::Position::missing());
        });
    }

    void generics(
        Luau::AstArray<Luau::AstGenericType*> types,
        Luau::AstArray<Luau::AstGenericTypePack*> packs,
        Luau::Position open = Luau::Position::missing(),
        Luau::AstArray<Luau::Position> commas = {},
        Luau::Position close = Luau::Position::missing()
    )
    {
        if (types.size == 0 && packs.size == 0)
            return;
        key("generics");
        Luau::Position start = begin("Generics");
        keywordAt("open", open, "<");
        punctuated("items", types.size + packs.size, commas, ",", [&](size_t i) {
            if (i < types.size)
                generic(types.data[i]);
            else
                genericPack(packs.data[i - types.size]);
        });
        keywordAt("close", close, ">");
        end(start);
    }

    void typeArguments(Luau::AstArray<Luau::AstTypeOrPack> list, const Luau::CstTypeInstantiation& data)
    {
        key("typeArguments");
        Luau::Position start = begin("TypeArguments");
        keyword("open1", data.leftArrow1Position, "<");
        keyword("open2", data.leftArrow2Position, "<");
        punctuated("items", list.size, data.commaPositions, ",", [&](size_t i) {
            typeOrPack(list.data[i]);
        });
        keyword("close1", data.rightArrow1Position, ">");
        keyword("close2", data.rightArrow2Position, ">");
        end(start);
    }

    bool bare(Luau::AstAttr* attr)
    {
        if (!cst.find(attr))
        {
            fail("cst writer: missing CST data for attribute at line " + std::to_string(attr->location.begin.line + 1));
            return false;
        }
        const Luau::CstAttr* data = tryCstOf<Luau::CstAttr>(attr);
        return data && data->hasAt;
    }

    void attribute(Luau::AstAttr* attr, bool isBare)
    {
        Luau::Position start = begin("Attribute");
        if (isBare)
        {
            keyword("at", attr->location.begin, "@");
            token("name", after(attr->location.begin, 1), attr->location.end);
        }
        else
        {
            tok("name", attr->location.begin, strlen(attr->name.value));
            if (auto data = tryCstOf<Luau::CstParametrizedAttr>(attr))
            {
                if (has(data->openParenPosition))
                    tok("open", data->openParenPosition, 1);
                exprs("arguments", attr->args, data->argsCommaPositions);
                if (has(data->closeParenPosition))
                    tok("close", data->closeParenPosition, 1);
            }
            else if (attr->args.size > 0)
                fail("cst writer: attribute arguments without CST data at line " + std::to_string(attr->location.begin.line + 1));
        }
        end(start);
    }

    void attrs(Luau::AstArray<Luau::AstAttr*> list, Luau::AstArray<Luau::CstAttrList*> lists)
    {
        if (list.size == 0)
            return;
        key("attributes");
        openArr();
        size_t i = 0;
        size_t listIndex = 0;
        while (i < list.size && !failed())
        {
            if (bare(list.data[i]))
            {
                attribute(list.data[i++], true);
                continue;
            }
            Luau::CstAttrList* group = listIndex < lists.size ? lists.data[listIndex++] : nullptr;
            Luau::Position start = begin("AttributeList");
            keywordAt("open", group ? group->atBracketPosition : Luau::Position::missing(), "@[");
            key("items");
            openArr();
            size_t comma = 0;
            while (!failed())
            {
                openObj();
                key("node");
                attribute(list.data[i++], false);
                bool more = group ? comma < group->commaPositions.size : peekByte() == ',';
                if (more)
                    keywordAt("separator", group ? group->commaPositions.data[comma++] : Luau::Position::missing(), ",");
                closeObj();
                if (!more)
                    break;
                if (i >= list.size || bare(list.data[i]))
                {
                    fail("cst writer: attribute list ends early at line " + std::to_string(list.data[i - 1]->location.begin.line + 1));
                    break;
                }
            }
            closeArr();
            keywordAt("close", group ? group->closeBracketPosition : Luau::Position::missing(), "]");
            end(start);
        }
        closeArr();
    }

    void block(const char* name, Luau::AstStatBlock* block)
    {
        key(name);
        begin("Block", block->location);
        key("body");
        openArr();
        for (size_t i = 0; i < block->body.size; i++)
            stat(block->body.data[i]);
        closeArr();
        closeObj();
    }

    void functionBody(Luau::AstExprFunction* function)
    {
        Luau::CstExprFunction* data = cstOf<Luau::CstExprFunction>(function, "function");
        if (!data)
            return;
        key("body");
        begin("FunctionBody", function->location);
        generics(function->generics, function->genericPacks, data->openGenericsPosition, data->genericsCommaPositions, data->closeGenericsPosition);
        if (!function->argLocation)
        {
            fail("cst writer: function without a parameter list at line " + std::to_string(function->location.begin.line + 1));
            return;
        }
        tok("open", function->argLocation->begin, 1);
        locals("parameters", function->args, data->argsCommaPositions, data->argsAnnotationColonPositions);
        if (function->vararg)
            varargTail(function->varargLocation.begin, data->varargAnnotationColonPosition, function->varargAnnotation);
        tokEnd("close", *function->argLocation, 1);
        if (function->returnAnnotation)
            returnAnnotation(data->returnSpecifierPosition, function->returnAnnotation);
        block("block", function->body);
        keyword("end", function->body->location.end, "end");
        closeObj();
    }

    void expr(Luau::AstExpr* node)
    {
        if (failed())
            return;
        if (auto n = node->as<Luau::AstExprGroup>())
        {
            begin("Group", n->location);
            tok("open", n->location.begin, 1);
            key("expr");
            expr(n->expr);
            if (auto data = cstOf<Luau::CstExprGroup>(n, "group"))
                tok("close", data->closePosition, 1);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprConstantNil>())
        {
            begin("Nil", n->location);
            tokLoc("token", n->location);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprConstantBool>())
        {
            begin("Bool", n->location);
            tokLoc("token", n->location);
            closeObj();
        }
        else if (node->is<Luau::AstExprConstantNumber>())
        {
            begin("Number", node->location);
            tokLoc("token", node->location);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprConstantString>())
        {
            begin("String", n->location);
            tokLoc("token", n->location);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprLocal>())
            nameRef(n->local, n->local->name.value, n->location.begin);
        else if (auto n = node->as<Luau::AstExprGlobal>())
            nameRef(nullptr, n->name.value, n->location.begin);
        else if (auto n = node->as<Luau::AstExprVarargs>())
        {
            begin("Varargs", n->location);
            keyword("token", n->location.begin, "...");
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprCall>())
        {
            Luau::CstExprCall* data = cstOf<Luau::CstExprCall>(n, "call");
            if (!data)
                return;
            begin("Call", n->location);
            key("callee");
            expr(n->func);
            if (data->explicitTypes && has(data->explicitTypes->leftArrow1Position))
                typeArguments(n->typeArguments, *data->explicitTypes);
            if (has(data->openParens))
                tok("open", data->openParens, 1);
            exprs("arguments", n->args, data->commaPositions);
            if (has(data->closeParens))
                tok("close", data->closeParens, 1);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprIndexName>())
        {
            begin("IndexName", n->location);
            key("expr");
            expr(n->expr);
            tok("operator", n->opPosition, 1);
            tok("index", n->indexLocation.begin, strlen(n->index.value));
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprIndexExpr>())
        {
            Luau::CstExprIndexExpr* data = cstOf<Luau::CstExprIndexExpr>(n, "index expression");
            if (!data)
                return;
            begin("IndexExpr", n->location);
            key("expr");
            expr(n->expr);
            tok("open", data->openBracketPosition, 1);
            key("index");
            expr(n->index);
            tok("close", data->closeBracketPosition, 1);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprFunction>())
        {
            Luau::CstExprFunction* data = cstOf<Luau::CstExprFunction>(n, "function");
            if (!data)
                return;
            begin("FunctionExpr", n->location);
            attrs(n->attributes, data->attrLists);
            keyword("keyword", data->functionKeywordPosition, "function");
            functionBody(n);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprTable>())
        {
            Luau::CstExprTable* data = cstOf<Luau::CstExprTable>(n, "table");
            if (!data)
                return;
            if (data->items.size != n->items.size)
            {
                fail("cst writer: table item count mismatch at line " + std::to_string(n->location.begin.line + 1));
                return;
            }
            begin("Table", n->location);
            tok("open", n->location.begin, 1);
            key("items");
            openArr();
            for (size_t i = 0; i < n->items.size; i++)
            {
                const Luau::AstExprTable::Item& item = n->items.data[i];
                const Luau::CstExprTable::Item& itemData = data->items.data[i];
                begin("TableItem", Luau::Location{item.key ? item.key->location.begin : item.value->location.begin, item.value->location.end});
                if (item.kind == Luau::AstExprTable::Item::Kind::General)
                {
                    tok("open", itemData.indexerOpenPosition, 1);
                    key("key");
                    expr(item.key);
                    tok("close", itemData.indexerClosePosition, 1);
                    tok("equals", itemData.equalsPosition, 1);
                }
                else if (item.kind == Luau::AstExprTable::Item::Kind::Record)
                {
                    key("key");
                    expr(item.key);
                    tok("equals", itemData.equalsPosition, 1);
                }
                key("value");
                expr(item.value);
                if (itemData.separator != Luau::CstExprTable::Separator::Missing)
                    tok("separator", itemData.separatorPosition, 1);
                closeObj();
            }
            closeArr();
            tokEnd("close", n->location, 1);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprUnary>())
        {
            Luau::CstExprOp* data = cstOf<Luau::CstExprOp>(n, "unary operator");
            if (!data)
                return;
            begin("Unary", n->location);
            tok("operator", data->opPosition, Luau::toString(n->op).size());
            key("expr");
            expr(n->expr);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprBinary>())
        {
            Luau::CstExprOp* data = cstOf<Luau::CstExprOp>(n, "binary operator");
            if (!data)
                return;
            begin("Binary", n->location);
            key("left");
            expr(n->left);
            tok("operator", data->opPosition, Luau::toString(n->op).size());
            key("right");
            expr(n->right);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprTypeAssertion>())
        {
            Luau::CstExprTypeAssertion* data = cstOf<Luau::CstExprTypeAssertion>(n, "type assertion");
            if (!data)
                return;
            begin("TypeAssertion", n->location);
            key("expr");
            expr(n->expr);
            keyword("operator", data->opPosition, "::");
            key("annotation");
            type(n->annotation);
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprIfElse>())
        {
            Luau::CstExprIfElse* data = cstOf<Luau::CstExprIfElse>(n, "if expression");
            if (!data)
                return;
            begin("IfElse", n->location);
            keyword("if", n->location.begin, "if");
            conditionLocal(n->conditionLocal, n->conditionKeywordLocation, n->conditionEqualsLocation, data->annotationColonPosition);
            key("condition");
            expr(n->condition);
            if (n->hasThen)
                keyword("then", data->thenPosition, "then");
            key("trueExpr");
            expr(n->trueExpr);
            key("elseifs");
            openArr();
            while (!failed() && n->hasElse && n->falseExpr->is<Luau::AstExprIfElse>() && data->isElseIf)
            {
                n = n->falseExpr->as<Luau::AstExprIfElse>();
                data = cstOf<Luau::CstExprIfElse>(n, "elseif expression");
                if (!data)
                    return;
                begin("ElseIfExpr", n->location);
                keyword("keyword", n->location.begin, "elseif");
                conditionLocal(n->conditionLocal, n->conditionKeywordLocation, n->conditionEqualsLocation, data->annotationColonPosition);
                key("condition");
                expr(n->condition);
                if (n->hasThen)
                    keyword("then", data->thenPosition, "then");
                key("trueExpr");
                expr(n->trueExpr);
                closeObj();
            }
            closeArr();
            if (n->hasElse)
            {
                keyword("else", data->elsePosition, "else");
                key("falseExpr");
                expr(n->falseExpr);
            }
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprInterpString>())
        {
            Luau::CstExprInterpString* data = cstOf<Luau::CstExprInterpString>(n, "interpolated string");
            if (!data)
                return;
            begin("InterpString", n->location);
            key("parts");
            openArr();
            for (size_t i = 0; i < data->stringPositions.size; i++)
            {
                Luau::Position start = data->stringPositions.data[i];
                tokenValue(start, positionOf(offsetOf(start) + data->sourceStrings.data[i].size + 2));
                if (i < n->expressions.size)
                    expr(n->expressions.data[i]);
            }
            closeArr();
            closeObj();
        }
        else if (auto n = node->as<Luau::AstExprInstantiate>())
        {
            Luau::CstExprExplicitTypeInstantiation* data = cstOf<Luau::CstExprExplicitTypeInstantiation>(n, "type instantiation");
            if (!data)
                return;
            begin("Instantiate", n->location);
            key("expr");
            expr(n->expr);
            typeArguments(n->typeArguments, data->instantiation);
            closeObj();
        }
        else
            fail("cst writer: unmodelled expression at line " + std::to_string(node->location.begin.line + 1));
    }

    void stat(Luau::AstStat* node)
    {
        if (failed())
            return;
        Luau::Position derived = statBody(node);
        if (node->hasSemicolon)
            tokEnd("semicolon", node->location, 1);
        if (has(derived))
            end(derived);
        else
            closeObj();
    }

    bool synthesizedReturn(Luau::AstTypePack* pack)
    {
        auto explicitPack = pack->as<Luau::AstTypePackExplicit>();
        return explicitPack && explicitPack->typeList.types.size == 0 && !explicitPack->typeList.tailType && !cst.find(pack);
    }

    void signature(
        bool hasSelf,
        const Luau::AstTypeList& params,
        const Luau::AstArgumentName* names,
        bool vararg,
        Luau::Position varargPosition,
        Luau::AstTypePack* returnTypes
    )
    {
        seek("open", "(");
        size_t count = params.types.size + (hasSelf ? 1 : 0);
        punctuated(
            "parameters",
            count,
            {},
            ",",
            [&](size_t i) {
                if (hasSelf && i == 0)
                {
                    Luau::Position start = begin("FunctionTypeArgument");
                    seek("name", "self");
                    end(start);
                    return;
                }
                size_t index = hasSelf ? i - 1 : i;
                functionTypeArgument(&names[index], Luau::Position::missing(), params.types.data[index]);
            },
            vararg
        );
        if (vararg)
            varargTail(varargPosition, Luau::Position::missing(), params.tailType);
        seek("close", ")");
        if (!synthesizedReturn(returnTypes))
            returnAnnotation(Luau::Position::missing(), returnTypes);
    }

    void externTypeMember(const Luau::AstDeclaredExternTypeProperty& prop)
    {
        if (prop.isMethod)
        {
            auto function = prop.ty->as<Luau::AstTypeFunction>();
            if (!function)
            {
                fail("cst writer: extern type method without a function type at line " + std::to_string(prop.location.begin.line + 1));
                return;
            }
            Luau::Position start = begin("ExternTypeMethod");
            attrs(function->attributes, {});
            seek("function", "function");
            tok("name", prop.nameLocation.begin, strlen(prop.name.value));
            std::vector<Luau::AstArgumentName> names;
            for (size_t i = 0; i < function->argNames.size; i++)
            {
                if (!function->argNames.data[i])
                {
                    fail("cst writer: unnamed extern type method parameter at line " + std::to_string(prop.location.begin.line + 1));
                    return;
                }
                names.push_back(*function->argNames.data[i]);
            }
            signature(true, function->argTypes, names.data(), function->argTypes.tailType != nullptr, Luau::Position::missing(), function->returnTypes);
            end(start);
            return;
        }
        MemberDelimiters at;
        bool bracketed = byteAt(prop.location.begin) == '[';
        if (bracketed)
            at.open = prop.location.begin;
        propertyMember(prop.access, std::nullopt, bracketed, prop.nameLocation, prop.ty, at);
    }

    void externTypeIndexer(const Luau::AstTableIndexer* indexer)
    {
        MemberDelimiters at;
        at.open = indexer->location.begin;
        indexerMember(indexer, at);
    }

    Luau::Position statBody(Luau::AstStat* node)
    {
        Luau::Position derived = Luau::Position::missing();
        if (auto n = node->as<Luau::AstStatBlock>())
        {
            Luau::CstStatDo* data = cstOf<Luau::CstStatDo>(n, "do block");
            if (!data)
                return derived;
            begin("Do", n->location);
            keyword("do", n->location.begin, "do");
            block("body", n);
            keyword("end", data->endPosition, "end");
        }
        else if (auto n = node->as<Luau::AstStatIf>())
        {
            begin("If", n->location);
            keyword("if", n->location.begin, "if");
            conditionLocal(n->conditionLocal, n->conditionKeywordLocation, n->conditionEqualsLocation, ifStatColon(n));
            key("condition");
            expr(n->condition);
            if (n->thenLocation)
                keyword("then", n->thenLocation->begin, "then");
            block("body", n->thenbody);
            key("elseifs");
            openArr();
            while (!failed() && n->elsebody && n->elsebody->is<Luau::AstStatIf>())
            {
                n = n->elsebody->as<Luau::AstStatIf>();
                begin("ElseIf", n->location);
                keyword("keyword", n->location.begin, "elseif");
                conditionLocal(n->conditionLocal, n->conditionKeywordLocation, n->conditionEqualsLocation, ifStatColon(n));
                key("condition");
                expr(n->condition);
                if (n->thenLocation)
                    keyword("then", n->thenLocation->begin, "then");
                block("body", n->thenbody);
                closeObj();
            }
            closeArr();
            if (n->elsebody)
            {
                if (n->elseLocation)
                    keyword("else", n->elseLocation->begin, "else");
                Luau::AstStatBlock* elseBlock = n->elsebody->as<Luau::AstStatBlock>();
                if (!elseBlock)
                {
                    fail("cst writer: else branch is not a block at line " + std::to_string(n->location.begin.line + 1));
                    return derived;
                }
                block("elseBody", elseBlock);
                keyword("end", elseBlock->location.end, "end");
            }
            else
                keyword("end", n->thenbody->location.end, "end");
        }
        else if (auto n = node->as<Luau::AstStatWhile>())
        {
            begin("While", n->location);
            keyword("while", n->location.begin, "while");
            conditionLocal(n->conditionLocal, n->conditionKeywordLocation, n->conditionEqualsLocation, whileStatColon(n));
            key("condition");
            expr(n->condition);
            if (n->hasDo)
                keyword("do", n->doLocation.begin, "do");
            block("body", n->body);
            keyword("end", n->body->location.end, "end");
        }
        else if (auto n = node->as<Luau::AstStatRepeat>())
        {
            Luau::CstStatRepeat* data = cstOf<Luau::CstStatRepeat>(n, "repeat");
            if (!data)
                return derived;
            begin("Repeat", n->location);
            keyword("repeat", n->location.begin, "repeat");
            block("body", n->body);
            keyword("until", data->untilPosition, "until");
            key("condition");
            expr(n->condition);
        }
        else if (auto n = node->as<Luau::AstStatBreak>())
        {
            begin("Break", n->location);
            keyword("token", n->location.begin, "break");
        }
        else if (auto n = node->as<Luau::AstStatContinue>())
        {
            begin("Continue", n->location);
            keyword("token", n->location.begin, "continue");
        }
        else if (auto n = node->as<Luau::AstStatReturn>())
        {
            Luau::CstStatReturn* data = cstOf<Luau::CstStatReturn>(n, "return");
            if (!data)
                return derived;
            begin("Return", n->location);
            keyword("keyword", n->location.begin, "return");
            exprs("values", n->list, data->commaPositions);
        }
        else if (auto n = node->as<Luau::AstStatExpr>())
        {
            begin("ExprStat", n->location);
            key("expr");
            expr(n->expr);
        }
        else if (auto n = node->as<Luau::AstStatLocal>())
        {
            Luau::CstStatLocal* data = cstOf<Luau::CstStatLocal>(n, "local");
            if (!data)
                return derived;
            begin("Local", n->location);
            if (n->isExported && n->keywordLocation)
            {
                keyword("export", n->location.begin, "export");
                tok("keyword", n->keywordLocation->begin, 5);
            }
            else
                tok("keyword", n->location.begin, 5);
            locals("variables", n->vars, data->varsCommaPositions, data->varsAnnotationColonPositions);
            if (n->equalsSignLocation)
                tok("equals", n->equalsSignLocation->begin, 1);
            exprs("values", n->values, data->valuesCommaPositions);
        }
        else if (auto n = node->as<Luau::AstStatFor>())
        {
            Luau::CstStatFor* data = cstOf<Luau::CstStatFor>(n, "numeric for");
            if (!data)
                return derived;
            begin("For", n->location);
            keyword("for", n->location.begin, "for");
            key("variable");
            localDecl(n->var, data->annotationColonPosition);
            tok("equals", data->equalsPosition, 1);
            key("from");
            expr(n->from);
            tok("fromComma", data->endCommaPosition, 1);
            key("to");
            expr(n->to);
            if (n->step)
            {
                tok("toComma", data->stepCommaPosition, 1);
                key("step");
                expr(n->step);
            }
            if (n->hasDo)
                keyword("do", n->doLocation.begin, "do");
            block("body", n->body);
            keyword("end", n->body->location.end, "end");
        }
        else if (auto n = node->as<Luau::AstStatForIn>())
        {
            Luau::CstStatForIn* data = cstOf<Luau::CstStatForIn>(n, "generic for");
            if (!data)
                return derived;
            begin("ForIn", n->location);
            keyword("for", n->location.begin, "for");
            locals("variables", n->vars, data->varsCommaPositions, data->varsAnnotationColonPositions);
            if (n->hasIn)
                keyword("in", n->inLocation.begin, "in");
            exprs("values", n->values, data->valuesCommaPositions);
            if (n->hasDo)
                keyword("do", n->doLocation.begin, "do");
            block("body", n->body);
            keyword("end", n->body->location.end, "end");
        }
        else if (auto n = node->as<Luau::AstStatAssign>())
        {
            Luau::CstStatAssign* data = cstOf<Luau::CstStatAssign>(n, "assignment");
            if (!data)
                return derived;
            begin("Assign", n->location);
            exprs("variables", n->vars, data->varsCommaPositions);
            tok("equals", data->equalsPosition, 1);
            exprs("values", n->values, data->valuesCommaPositions);
        }
        else if (auto n = node->as<Luau::AstStatCompoundAssign>())
        {
            Luau::CstStatCompoundAssign* data = cstOf<Luau::CstStatCompoundAssign>(n, "compound assignment");
            if (!data)
                return derived;
            begin("CompoundAssign", n->location);
            key("variable");
            expr(n->var);
            tok("operator", data->opPosition, Luau::toString(n->op).size() + 1);
            key("value");
            expr(n->value);
        }
        else if (auto n = node->as<Luau::AstStatFunction>())
        {
            Luau::CstStatFunction* data = cstOf<Luau::CstStatFunction>(n, "function statement");
            if (!data)
                return derived;
            begin("FunctionStat", n->location);
            attrs(n->func->attributes, data->attrLists);
            keyword("keyword", data->functionKeywordPosition, "function");
            key("name");
            expr(n->name);
            functionBody(n->func);
        }
        else if (auto n = node->as<Luau::AstStatLocalFunction>())
        {
            Luau::CstStatLocalFunction* data = cstOf<Luau::CstStatLocalFunction>(n, "local function");
            if (!data)
                return derived;
            begin("LocalFunction", n->location);
            attrs(n->func->attributes, data->attrLists);
            if (n->name->isExported)
                keyword("export", data->localKeywordPosition, "export");
            else
                tok("local", data->localKeywordPosition, 5);
            keyword("keyword", data->functionKeywordPosition, "function");
            key("name");
            localDecl(n->name, Luau::Position::missing());
            functionBody(n->func);
        }
        else if (auto n = node->as<Luau::AstStatTypeAlias>())
        {
            Luau::CstStatTypeAlias* data = cstOf<Luau::CstStatTypeAlias>(n, "type alias");
            if (!data)
                return derived;
            begin("TypeAlias", n->location);
            if (n->exported)
                keyword("export", n->location.begin, "export");
            keyword("keyword", data->typeKeywordPosition, "type");
            tok("name", n->nameLocation.begin, strlen(n->name.value));
            generics(n->generics, n->genericPacks, data->genericsOpenPosition, data->genericsCommaPositions, data->genericsClosePosition);
            tok("equals", data->equalsPosition, 1);
            key("value");
            type(n->type);
        }
        else if (auto n = node->as<Luau::AstStatTypeFunction>())
        {
            Luau::CstStatTypeFunction* data = cstOf<Luau::CstStatTypeFunction>(n, "type function");
            if (!data)
                return derived;
            begin("TypeFunctionStat", n->location);
            if (n->exported)
                keyword("export", n->location.begin, "export");
            keyword("keyword", data->typeKeywordPosition, "type");
            keyword("function", data->functionKeywordPosition, "function");
            tok("name", n->nameLocation.begin, strlen(n->name.value));
            functionBody(n->body);
        }
        else if (auto n = node->as<Luau::AstStatDeclareGlobal>())
        {
            derived = begin("DeclareGlobal");
            keyword("declare", n->location.begin, "declare");
            tok("name", n->nameLocation.begin, strlen(n->name.value));
            seek("colon", ":");
            key("annotation");
            type(n->type);
        }
        else if (auto n = node->as<Luau::AstStatDeclareFunction>())
        {
            derived = begin("DeclareFunction");
            attrs(n->attributes, {});
            keyword("declare", n->location.begin, "declare");
            seek("function", "function");
            tok("name", n->nameLocation.begin, strlen(n->name.value));
            generics(n->generics, n->genericPacks);
            signature(false, n->params, n->paramNames.data, n->vararg, n->varargLocation.begin, n->retTypes);
        }
        else if (auto n = node->as<Luau::AstStatDeclareExternType>())
        {
            derived = begin("DeclareExternType");
            seek("declare", "declare");
            seek("extern", "extern");
            seek("keyword", "type");
            tok("name", n->location.begin, strlen(n->name.value));
            if (n->superName)
            {
                seek("extends", "extends");
                seek("super", n->superName->value);
            }
            seek("with", "with");
            key("members");
            openArr();
            size_t propIndex = 0;
            bool indexerPending = n->indexer != nullptr;
            while ((propIndex < n->props.size || indexerPending) && !failed())
            {
                bool indexerNext =
                    indexerPending && (propIndex >= n->props.size || n->indexer->location.begin < n->props.data[propIndex].location.begin);
                if (indexerNext)
                {
                    externTypeIndexer(n->indexer);
                    indexerPending = false;
                }
                else
                    externTypeMember(n->props.data[propIndex++]);
            }
            closeArr();
            seek("end", "end");
        }
        else
            fail("cst writer: unmodelled statement at line " + std::to_string(node->location.begin.line + 1));
        return derived;
    }

    void root(Luau::AstStatBlock* rootBlock)
    {
        begin("Root", rootBlock->location);
        block("body", rootBlock);
        closeObj();
        if (cstFaultArmed)
        {
            cstFaultArmed = false;
            closeObj();
        }
        if (!failed() && !needComma.empty())
            fail("cst writer: unbalanced containers at end of file");
    }
};

char* transfer(const std::string& text)
{
    char* result = static_cast<char*>(malloc(text.size() + 1));
    memcpy(result, text.data(), text.size());
    result[text.size()] = '\0';
    return result;
}

Luau::ParseResult parse(const char* src, size_t len, Luau::Allocator& allocator, Luau::AstNameTable& names, bool storeCstData)
{
    initFlags();

    Luau::ParseOptions options;
    options.captureComments = true;
    options.allowDeclarationSyntax = true;
    options.storeCstData = storeCstData;

    return Luau::Parser::parse(src, len, names, allocator, std::move(options));
}

std::string parseErrors(const Luau::ParseResult& parseResult)
{
    std::string out;
    out.push_back(PARSE_ERROR_MARKER);
    for (const Luau::ParseError& error : parseResult.errors)
    {
        out += error.getMessage();
        out.push_back('\n');
    }
    return out;
}

}

extern "C"
{

// Each result is a malloc'd NUL-terminated string that the caller frees with
// free_result.
const char* parse_to_json(const char* src, size_t len)
{
    Luau::Allocator allocator;
    Luau::AstNameTable names(allocator);
    Luau::ParseResult parseResult = parse(src, len, allocator, names, false);

    if (!parseResult.errors.empty())
        return transfer(parseErrors(parseResult));
    return transfer(Luau::toJson(parseResult.root, parseResult.commentLocations));
}

const char* parse_to_cst_json(const char* src, size_t len)
{
    Luau::Allocator allocator;
    Luau::AstNameTable names(allocator);
    Luau::ParseResult parseResult = parse(src, len, allocator, names, true);

    if (!parseResult.errors.empty())
        return transfer(parseErrors(parseResult));

    try
    {
        CstWriter writer(parseResult.cstNodeMap, src, len);
        writer.out.reserve(len * 8);
        writer.root(parseResult.root);
        if (writer.failed())
            return transfer(DEFECT_MARKER + writer.failure);
        return transfer(writer.out);
    }
    catch (const std::exception& error)
    {
        return transfer(DEFECT_MARKER + std::string("cst writer: ") + error.what());
    }
}

void inject_cst_fault()
{
    cstFaultArmed = true;
}

void free_result(const char* ptr)
{
    free(const_cast<char*>(ptr));
}

}
