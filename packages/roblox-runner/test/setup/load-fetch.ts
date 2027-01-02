import assert from "node:assert/strict";

// Deleting this read moves undici's load into the first HTTP test.
assert.equal(typeof Response, "function");
