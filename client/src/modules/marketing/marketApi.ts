export const root = "/api/crm/v1/employee-offers/";
export function metric(
  token: string,
  id: number,
  placement: string,
  action: string,
  kind: string,
  source_id = id
) {
  void fetch(root + id + "/" + action, {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    credentials: "omit",
    keepalive: true,
    body: JSON.stringify({ kind, source_id, placement }),
  }).catch(() => {});
}
