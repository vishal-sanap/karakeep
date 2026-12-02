import path from "node:path";
import type { NextConfig } from "next";

// `pnpm cf:build` sets this: the Cloudflare Workers build swaps Node-only modules.
const cloudflare = process.env.UNFOLD_TARGET === "cloudflare";
const here = (p: string) => path.join(process.cwd(), p);

/** Node-only module (by source path, extension-less) → its Workers version. */
const WORKERS_SWAPS: Record<string, string> = {
  [here("src/lib/fetcher")]: here("src/lib/cf/fetcher.workers.ts"),
  [here("src/lib/ai/embeddings")]: here("src/lib/cf/embeddings.workers.ts"),
  [here("src/lib/queue")]: here("src/lib/cf/queue.workers.ts"),
};

const nextConfig: NextConfig = {
  // Node: local embeddings load native ONNX binaries; keep them out of the bundle.
  // Workers: postgres stays external so OpenNext bundles its `workerd` entry (cloudflare:sockets).
  serverExternalPackages: cloudflare ? ["postgres"] : ["@huggingface/transformers", "onnxruntime-node", "sharp"],
  webpack: cloudflare
    ? (config, { webpack }) => {
        config.plugins.push(
          new webpack.NormalModuleReplacementPlugin(/(fetcher|embeddings|queue)$/, (resource: { request: string; context: string }) => {
            const req = resource.request;
            const abs = req.startsWith("@/") ? here("src/" + req.slice(2)) : req.startsWith(".") ? path.resolve(resource.context, req) : null;
            if (abs && WORKERS_SWAPS[abs]) resource.request = WORKERS_SWAPS[abs];
          }),
        );
        return config;
      }
    : undefined,
};

export default nextConfig;
