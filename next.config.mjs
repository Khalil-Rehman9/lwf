/** @type {import('next').NextConfig} */
export default {
  serverExternalPackages: ["argon2", "exceljs", "twilio"],
  async headers() {
    return [{ source: "/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] }];
  },
};
