import { createFileRoute } from "@tanstack/react-router";
import { requireStaff, staffError, staffJson, UUID_RE } from "@/lib/staff.server";
import { supabaseAdmin } from "@/lib/integrations/my-supabase/client.server";

// A product photo for a client's store, uploaded by staff. Same Bunny storage
// and path as api.products.upload-image, but the store comes from the form
// (checked to exist) because the caller isn't its owner.
//
// POST multipart/form-data: store_id, file (JPEG/PNG/WEBP/GIF, up to 15 MB)
const MAX_BYTES = 15 * 1024 * 1024;
const EXT_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

export const Route = createFileRoute("/api/staff/upload-image")({
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        const auth = await requireStaff(request);
        if (!auth.ok) return auth.response;

        const zone = process.env.BUNNY_STORAGE_ZONE_NAME;
        const password = process.env.BUNNY_STORAGE_PASSWORD;
        const endpoint = process.env.BUNNY_STORAGE_ENDPOINT ?? "https://storage.bunnycdn.com";
        const pullZone = process.env.BUNNY_PULL_ZONE_HOSTNAME;
        if (!zone || !password || !pullZone) {
          console.error("Staff image upload: Bunny Storage is not configured");
          return staffError("File storage is not configured", 500);
        }

        let form: FormData;
        try {
          form = await request.formData();
        } catch {
          return staffError("Expected multipart/form-data", 400);
        }
        const storeId = form.get("store_id");
        const file = form.get("file");
        if (typeof storeId !== "string" || !UUID_RE.test(storeId)) {
          return staffError("Not found", 404);
        }
        if (!(file instanceof File) || file.size === 0) return staffError("file is required", 400);
        if (file.size > MAX_BYTES) return staffError("That photo is over 15 MB", 413);
        const ext = EXT_BY_TYPE[file.type];
        if (!ext) return staffError("Only JPEG, PNG, WEBP or GIF images are supported", 400);

        const { data: store } = await supabaseAdmin
          .from("stores")
          .select("id")
          .eq("id", storeId)
          .maybeSingle();
        if (!store) return staffError("Not found", 404);

        const remotePath = `products/${storeId}/${crypto.randomUUID()}.${ext}`;
        const res = await fetch(`${endpoint.replace(/\/+$/, "")}/${zone}/${remotePath}`, {
          method: "PUT",
          headers: { AccessKey: password, "Content-Type": file.type },
          body: file,
        });
        if (!res.ok) {
          console.error("Staff image upload failed:", res.status);
          return staffError("Could not store the photo", 502);
        }
        return staffJson({ url: `https://${pullZone}/${remotePath}` }, { status: 201 });
      },
    },
  },
});
