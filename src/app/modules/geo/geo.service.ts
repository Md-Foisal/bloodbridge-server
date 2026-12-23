// districts and upazilas from github.com/nuhil/bangladesh-geocode (64 districts, 497 upazilas).
// the files are a phpmyadmin json export: [header, database, { type: "table", data: [...] }]
import districtsFile from "./data/districts.json" with { type: "json" };
import upazilasFile from "./data/upazilas.json" with { type: "json" };
import type { District, Upazila } from "./geo.interface.js";

type ExportFile = Array<{ type: string; data?: Array<Record<string, string>> }>;

const tableRows = (file: unknown) => (file as ExportFile).find((part) => part.type === "table")?.data ?? [];
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

const districts: District[] = tableRows(districtsFile)
  .map((row) => ({ id: row.id, name: row.name, bn_name: row.bn_name }))
  .sort(byName);

const upazilas: Upazila[] = tableRows(upazilasFile)
  .map((row) => ({ id: row.id, district_id: row.district_id, name: row.name, bn_name: row.bn_name }))
  .sort(byName);

type Resolved = { ok: true; district: District; upazila: Upazila } | { ok: false; error: string };

const districtById = new Map(districts.map((d) => [d.id, d]));
const divisionOf = new Map(tableRows(districtsFile).map((row) => [row.id, row.division_id]));
const upazilaById = new Map(upazilas.map((u) => [u.id, u]));

export const geoService = {
  districts: () => districts,
  upazilas: (districtId?: string) => (districtId ? upazilas.filter((u) => u.district_id === districtId) : upazilas),
  district: (id: string) => districtById.get(id),
  upazila: (id: string) => upazilaById.get(id),
  // the other districts in the same division
  neighbours: (districtId: string) => {
    const division = divisionOf.get(districtId);
    return division ? [...divisionOf].filter(([id, d]) => d === division && id !== districtId).map(([id]) => id) : [];
  },

  // turns a district + upazila id pair into names, or says what is wrong
  resolve(districtId: string, upazilaId: string): Resolved {
    const district = districtById.get(districtId);
    if (!district) return { ok: false, error: "Pick a valid district" };
    const upazila = upazilaById.get(upazilaId);
    if (!upazila || upazila.district_id !== district.id) return { ok: false, error: "This upazila is not in the selected district" };
    return { ok: true, district, upazila };
  },
};
