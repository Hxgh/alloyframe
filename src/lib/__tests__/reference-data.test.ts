import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import profiles from "../../../data/catalog/profiles.json";

test("公开设计和目录原文都通过各自声明的本地编辑器 Schema，不预填默认值", async () => {
  const root = new URL("../../../data/", import.meta.url);
  const ajv = new Ajv2020();
  addFormats(ajv);
  const designs = (await readdir(new URL("designs/", root))).filter((name) => name.endsWith(".json"));
  assert.ok(designs.length > 0);
  for (const path of [...designs.map((name) => `designs/${name}`), "catalog/profiles.json", "catalog/accessories.json"]) {
    const file = new URL(path, root);
    const input = JSON.parse(await readFile(file, "utf8"));
    const schemaFile = new URL(input.$schema, file);
    assert.equal(schemaFile.href, new URL(path.startsWith("designs/") ? "design.schema.json" : path.replace(/\.json$/, ".schema.json"), root).href);
    const validate = ajv.compile<Record<string, unknown>>(JSON.parse(await readFile(schemaFile, "utf8")));
    assert.ok(validate(input), `${path}: ${ajv.errorsText(validate.errors)}`);
    if (path.startsWith("designs/")) assert.equal(validate({ ...input, units: "m" }), false);
  }
});

test("手册的 4040 挠度表与目录惯性矩和简支梁均布线载荷算例一致", async () => {
  const guide = await readFile(new URL("../../../docs/01-材料与型材规格.md", import.meta.url), "utf8");
  const inertia = profiles.profiles.find((profile) => profile.id === "4040")!.inertia;
  const rows = [...guide.matchAll(/^\| (\d+)mm \| ([\d.]+)mm \|/gm)];
  assert.deepEqual(rows.map((row) => Number(row[1])), [600, 1000, 1500, 2000]);
  for (const [, span, value] of rows) {
    assert.equal(value, (5 * 1 * Number(span) ** 4 / (384 * 69000 * inertia)).toFixed(2), `跨度 ${span}mm`);
  }
});
