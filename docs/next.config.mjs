import { createMDX } from "fumadocs-mdx/next";

/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  // Static site: deployed as plain files (Cloudflare Pages), search runs in the browser
  output: "export",
  images: { unoptimized: true },
};

const withMDX = createMDX();

export default withMDX(config);
