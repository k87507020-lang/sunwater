import './globals.css';

export const metadata = {
  title: '請假條例機器人',
  description: '請假與加班規定問答（RAG）',
};

export default function RootLayout({ children }) {
  return (
    <html lang="zh-Hant">
      <body>{children}</body>
    </html>
  );
}
