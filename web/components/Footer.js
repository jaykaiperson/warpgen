'use client';

import { useState } from 'react';
import Jumpscare from './Jumpscare';

export default function Footer() {
  const [scare, setScare] = useState(0);
  return (
    <>
      <footer className="foot">
        <span className="foot-license">Свободная лицензия: можно копировать и менять сайт, но только на некоммерческой основе.</span>
        <span className="foot-btns">
          <a className="btn btn-dim" href="https://github.com/jaykaiperson/fortochka" target="_blank" rel="noopener">GitHub</a>
          <button type="button" className="btn btn-dim" onClick={() => setScare((n) => n + 1)}>MAX</button>
        </span>
      </footer>
      <Jumpscare token={scare} />
    </>
  );
}
