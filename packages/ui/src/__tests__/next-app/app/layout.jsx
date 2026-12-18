// The root layout: the token pack and the stylesheets, as a product's layout loads them.
import { COMPONENT_CSS, WORKBENCH_CSS } from "@infrabyx/ui";
import { themeCss } from "@infrabyx/ui/tokens";

export const metadata = { title: "Shell in Next.js · Example Co" };

export default function RootLayout({ children }) {
  return (
    <html lang="en-IN" data-theme="light" data-ibx-style="workbench" data-density="compact">
      <head>
        <style>{`${themeCss("FBX")}\n${COMPONENT_CSS}\n${WORKBENCH_CSS}`}</style>
      </head>
      <body>{children}</body>
    </html>
  );
}
