/** @type {import('next').NextConfig} */
export default {
  serverExternalPackages: ["argon2", "exceljs", "twilio"],
  async headers() {
    // No full CSP on purpose: Next injects inline scripts and a strict policy would break the app. frame-ancestors alone blocks clickjacking.
    return [{ source: "/:path*", headers: [
      { key: "X-Robots-Tag", value: "noindex, nofollow" }, { key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    ] }];
  },
};
