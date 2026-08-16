'use client';

import { usePathname } from 'next/navigation';

export default function Header() {
  const path = usePathname() || '/';

  return (
    <div className="top">
      <h1 className="brand">форточка</h1>
      <nav className="nav" aria-label="nav">
        <a className={'chip' + (path === '/' ? ' active' : '')} href="/">Получить VPN</a>
        <a className={'chip' + (path.startsWith('/whatisit') ? ' active' : '')} href="/whatisit">Что это</a>
      </nav>
    </div>
  );
}
