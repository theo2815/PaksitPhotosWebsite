export const metadata = {
  title: 'Photo gallery',
  robots: { index: false, follow: false },
};

export default function ShareLayout({ children }) {
  return <main>{children}</main>;
}
