"use server";
import { requireUser } from "../auth/dal";
import { markErpNoticesRead } from "../notify";

export async function markNoticesRead() {
  const user = await requireUser();
  return markErpNoticesRead(user.id);
}
