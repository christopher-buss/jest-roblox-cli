import type { ConfigSource } from "@isentinel/config-loader";

import { source as widgetSource } from "#test/helpers/widget.ts";

export const source = widgetSource satisfies ConfigSource<typeof widgetSource.schema.infer>;
