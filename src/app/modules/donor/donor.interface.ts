import type { BloodGroup } from "../../utils/constants.js";

// what the public search shows about a person. no email, no phone
export interface PublicDonor {
  id: string;
  name: string;
  image: string | null;
  bloodGroup: BloodGroup | null;
  district: string | null;
  upazila: string | null;
  eligible: boolean;
  available: boolean;
  nextEligibleAt: string | null;
  match: "exact" | "compatible"; // compatible only shows up with includeCompatible
}
