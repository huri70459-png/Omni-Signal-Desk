import type {Metadata} from 'next';
import './globals.css'; // Global styles

export const metadata: Metadata = {
  title: 'CORTEX Admin — ULTRON Mission Control',
  description: 'Interactive mission-control dashboard with realtime analytics, project management, CRM pipeline board, command palette, control deck, item catalogue and regional insights.',
  openGraph: {
    title: 'CORTEX Admin — ULTRON Mission Control',
    description: 'Interactive mission-control dashboard with realtime analytics, project management, CRM pipeline board, command palette, control deck, item catalogue and regional insights.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'CORTEX Admin — ULTRON Mission Control',
    description: 'Interactive mission-control dashboard with realtime analytics, project management, CRM pipeline board, command palette, control deck, item catalogue and regional insights.',
  },
};

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en">
      <body className="m-0 p-0 overflow-hidden bg-[#060a17]" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
