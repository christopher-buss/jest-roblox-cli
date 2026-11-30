/** Specifier of the virtual module that holds istanbul's html assets. */
export const ISTANBUL_HTML_ASSETS_ID: "virtual:istanbul-html-assets";

/**
 * The source of the module `ISTANBUL_HTML_ASSETS_ID` stands for: a default
 * export holding istanbul's html assets, read out of the installed
 * `istanbul-reports`.
 */
export function buildIstanbulHtmlAssetsModule(): string;
