import './globals.css';

export const metadata = {
  title: 'Member Re-enrollment',
  description: 'Club member re-enrollment and event allocation',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
