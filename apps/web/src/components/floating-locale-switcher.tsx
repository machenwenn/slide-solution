import { LocaleSwitcher } from "@/components/locale-switcher";

// Floating language picker for pages without the user header (home, login,
// play, projector, 404). Authenticated pages (/presentations, /host) show the picker
// inside the UserHeader instead.
export function FloatingLocaleSwitcher() {
  return (
    <div className="fixed right-3 top-3 z-10">
      <LocaleSwitcher />
    </div>
  );
}
