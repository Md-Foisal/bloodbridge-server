import type { Role, UserStatus } from "../../utils/constants.js";

export interface UserListQuery {
  page: number;
  limit: number;
  status?: UserStatus;
  role?: Role;
  search?: string;
}
