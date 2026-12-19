import { filesZipPlanSchema } from "@greenroom/shared";
import { api, getApiUrl } from "@/lib/api";

/** Download URL of the zip of Files entries (a folder includes its contents). */
export const filesZipUrl = (bandId: string, ids: string[]) =>
  `${getApiUrl()}/bands/${bandId}/files/zip?ids=${ids.map(encodeURIComponent).join(",")}`;

/** What the zip would hold; errors (503, 404, 422) surface before the browser download starts. */
export const fetchFilesZipPlan = (bandId: string, ids: string[]) =>
  api(
    `/bands/${bandId}/files/zip?check=1&ids=${ids.map(encodeURIComponent).join(",")}`,
    { schema: filesZipPlanSchema },
  );
