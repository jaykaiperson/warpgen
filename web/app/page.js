import Script from 'next/script';
import HomeClient from '../components/HomeClient';

export default function HomePage() {
  return (
    <>
      <Script src="/qrcode-gen.js" strategy="beforeInteractive" />
      <HomeClient />
    </>
  );
}
