import { requirePerm } from "@/lib/auth/dal";
import { ERP_PERMISSIONS } from "@/lib/permissions";
import { DEFAULT_ROLE, getErpRoles } from "@/lib/roles";
import { accessUsers, createRole, deleteRole, saveRole, setUserRole } from "@/lib/actions/access";
import { Card, Field, Flash, PageHeader, btnDanger, btnPrimary, btnSecondary, input, type SP } from "@/components/ui";

export const metadata = { title: "ERP access" };

/** ERP roles and who has which. Kept in the ERP, separate from the CRM's roles. */
export default async function AccessPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePerm("erp.access");
  const sp = await searchParams;
  const roles = getErpRoles(true);
  const users = await accessUsers();
  const count = (k: string) => users.filter((u) => u.role !== "SUPER_ADMIN" && (u.erp_role ?? DEFAULT_ROLE) === k).length;
  return (
    <div>
      <PageHeader title="ERP access" sub="Every user can open the ERP. Their ERP role decides which modules they can use. These roles are separate from the CRM's." />
      <Flash sp={sp} />

      <Card title="Users" >
        <div id="users" className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="text-left text-ink-2"><tr><th className="p-2">User</th><th className="p-2">ERP role</th></tr></thead>
            <tbody className="divide-y divide-line">
              {users.map((u) => (
                <tr key={u.id} className={u.active ? "" : "opacity-50"}>
                  <td className="p-2"><b>{u.name}</b>{!u.active && " (inactive)"}<div className="text-ink-3">{u.email}</div></td>
                  <td className="p-2">
                    {u.role === "SUPER_ADMIN" ? <span className="font-semibold">Super Admin: everything</span> : (
                      <form action={setUserRole} className="flex flex-wrap gap-2">
                        <input type="hidden" name="user_id" value={u.id} />
                        <select name="role" defaultValue={u.erp_role ?? DEFAULT_ROLE} className="min-h-11 rounded-xl border border-line bg-surface px-3">
                          {roles.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
                        </select>
                        <button className={btnSecondary}>Set</button>
                      </form>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {roles.map((r) => (
        <Card key={r.key} title={`${r.label} · ${count(r.key)} user(s)`}>
          <form id={`role-${r.key}`} action={saveRole} className="space-y-3">
            <input type="hidden" name="key" value={r.key} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name"><input name="label" defaultValue={r.label} className={input} /></Field>
              <Field label="Description"><input name="description" defaultValue={r.description ?? ""} className={input} /></Field>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {ERP_PERMISSIONS.map(([k, label, hint]) => (
                <label key={k} className="flex gap-3 rounded-xl border border-line p-3">
                  <input type="checkbox" name={`perm_${k}`} defaultChecked={k === "erp.view" || r.permissions.includes("*") || r.permissions.includes(k)} disabled={k === "erp.view"} className="mt-1 size-5 shrink-0" />
                  <span><b>{label}</b><span className="block text-sm text-ink-3">{hint}</span></span>
                </label>
              ))}
            </div>
            <button className={btnPrimary}>Save {r.label}</button>
          </form>
          {r.key !== DEFAULT_ROLE && (
            <form action={deleteRole} className="mt-3"><input type="hidden" name="key" value={r.key} />
              <button className={btnDanger} disabled={count(r.key) > 0} title={count(r.key) ? "Give its users another role first" : undefined}>Delete role</button></form>
          )}
        </Card>
      ))}

      <Card title="Add a role">
        <form action={createRole} className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end">
          <Field label="Name"><input name="label" required placeholder="e.g. Warehouse operator" className={input} /></Field>
          <Field label="Description"><input name="description" className={input} /></Field>
          <button className={btnPrimary}>Add role</button>
        </form>
      </Card>
    </div>
  );
}
