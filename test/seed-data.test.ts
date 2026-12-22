import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { geoService } from "../src/app/modules/geo/geo.service.js";
import { hospitals, hospitalsIn } from "../scripts/seed-data.js";

describe("seed hospitals", () => {
  test("every one of the 64 districts has at least one hospital", () => {
    const districts = geoService.districts();
    assert.equal(districts.length, 64);
    for (const d of districts) {
      const list = hospitalsIn(d.name);
      assert.ok(list.length >= 1, d.name);
      assert.ok(list.every((h) => h.name.length > 5 && h.address.includes(d.name.split(" ")[0]) || hospitals[d.name]), d.name);
    }
  });

  test("the real hospitals we listed stay as they are", () => {
    assert.equal(hospitalsIn("Dhaka")[0].name, "Dhaka Medical College Hospital");
    assert.match(hospitalsIn("Panchagarh")[0].name, /^Panchagarh (Sadar Hospital|250 Bed General Hospital)$/);
    for (const name of Object.keys(hospitals)) assert.ok(geoService.districts().some((d) => d.name === name), `${name} is a real district`);
  });
});
