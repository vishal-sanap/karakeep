import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// Every page is dynamic (per-user), so no incremental cache is needed.
export default defineCloudflareConfig({});
