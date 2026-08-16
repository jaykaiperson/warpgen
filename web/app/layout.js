import './globals.css';
import Header from '../components/Header';
import Footer from '../components/Footer';

export const metadata = {
  title: 'форточка',
  description: 'Бесплатный VPN, чтобы открыть Инстаграм',
};

export default function RootLayout({ children }) {
  return (
    <html lang="ru">
      <body>
        <main>
          <Header />
          {children}
          <div className="divider" aria-hidden="true"><span>✦</span></div>
          <Footer />
        </main>
      </body>
    </html>
  );
}
