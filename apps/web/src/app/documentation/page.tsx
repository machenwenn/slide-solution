import { t } from "@slide-solution/shared";
import { DocumentationClient } from "@/components/documentation-client";
import { SiteFooter } from "@/components/site-footer";

export const dynamic = "force-dynamic";

export const metadata = { title: t("docs.title") };

// Public documentation page (spec lot 9 §1): no account required. Lists every
// slide type with icon, localized name, goal, example, participant
// interactions and timer/scoring rules, plus a representative preview.
export default function DocumentationPage() {
  return (
    <>
      <DocumentationClient />
      <SiteFooter />
    </>
  );
}
