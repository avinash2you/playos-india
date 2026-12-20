/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: [
    "@playos/db",
    "@playos/payments",
    "@playos/ui",
    "@playos/validators",
  ],
};

export default nextConfig;
