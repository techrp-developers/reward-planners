import { toast } from "sonner";
import { confirmDialog } from "../../../common/utils/confirmDialog";
import { notificationApi } from "./notificationApi";
import { apiErrorMessage } from "./notificationUtils";

export async function deleteCampaigns(rows: { campaign_id: number; name: string }[], scope: string) {
  const ids = [...new Set(rows.map(row => Number(row.campaign_id)))];
  if (!ids.length || !ids.every(id => Number.isSafeInteger(id) && id > 0)) {
    toast.error("Refresh the campaign list and try again.");
    return;
  }
  const names = rows.slice(0, 5).map(row => `#${row.campaign_id} ${row.name}`).join(", ");
  if (!await confirmDialog({
    title: ids.length === 1 ? "Delete this campaign?" : `Delete ${ids.length} campaigns?`,
    text: `${scope} ${names}${rows.length > 5 ? ` and ${rows.length - 5} more` : ""}. Pending sends will stop. Sent messages cannot be recalled. History will show Cancelled.`,
    confirmButtonText: ids.length === 1 ? "Delete" : `Delete ${ids.length} campaigns`,
    cancelButtonText: "Keep campaigns",
  })) return;
  const deleted = new Set<number>();
  try {
    if (ids.length === 1) {
      await notificationApi.cancelCampaign(ids[0]);
      deleted.add(ids[0]);
    } else {
      for (let i = 0; i < ids.length; i += 100) {
        const result = await notificationApi.cancelCampaigns(ids.slice(i, i + 100));
        result.cancelled.forEach(id => deleted.add(id));
      }
    }
    if (deleted.size === ids.length) toast.success(`Deleted ${deleted.size} campaign(s).`);
    else toast.error(`Deleted ${deleted.size} of ${ids.length}. Check the remaining campaigns before uploading again.`);
  } catch (error) {
    toast.error(`Confirmed ${deleted.size} of ${ids.length} deletions. ${apiErrorMessage(error)} Check History before retrying.`);
  }
  return deleted;
}
