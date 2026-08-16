const isDev = process.env.npm_lifecycle_event === 'dev';

const nextConfig = {
  output: isDev ? undefined : 'export',
  trailingSlash: false,
  images: { unoptimized: true },
};

if (isDev) {
  nextConfig.rewrites = async () => [
    { source: '/api/:path*', destination: 'http://127.0.0.1:8080/api/:path*' },
  ];
}

export default nextConfig;
