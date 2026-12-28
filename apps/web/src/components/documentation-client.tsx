"use client";

import Link from "next/link";

import {
  APP_NAME,
  isQuizCategory,
  SLIDE_TYPES,
  slideTypeDesc,
  slideTypeName,
  t,
  type StringKey,
} from "@slide-solution/shared";
import { getSlideDefinition } from "@slide-solution/shared/authoring";
import { buttonClassName, useLocale } from "@slide-solution/ui";

import { HeaderMenu } from "@/components/header-menu";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { getSlideComponents } from "@/components/slides";
import { SlideTypeIcon } from "@/components/slides/icons";
import { slidePreviewProps } from "@/components/slides/preview";
import type { EditorSlide } from "@/components/slides/types";

// Documentation page body: client component subscribed to the
// active locale so every label, name and description re-renders live when the
// language changes. Anchor navigation is plain links, so it is fully keyboard
// and mobile usable; on small screens the sections stack vertically.

export function DocumentationClient() {
  useLocale();
  return (
    <main className="min-h-screen bg-canvas text-ink">
      <header className="sticky top-0 z-40 flex items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2">
        <Link href="/" className="text-lg font-bold text-primary">
          {APP_NAME}
        </Link>
        {/* Desktop: inline language picker; mobile: inside the dropdown. */}
        <div className="hidden md:block">
          <LocaleSwitcher />
        </div>
        <HeaderMenu>
          <LocaleSwitcher />
        </HeaderMenu>
      </header>
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-8">
        <h1 className="text-3xl font-bold">{t("docs.title")}</h1>
        <p className="mt-2 max-w-2xl text-ink-muted">{t("docs.intro")}</p>
        <nav aria-label={t("docs.nav_label")} className="mt-6">
          <ul className="flex flex-wrap gap-3">
            {SLIDE_TYPES.map((type) => (
              <li key={type}>
                <a
                  href={`#doc-${type}`}
                  className={buttonClassName({ variant: "secondary", size: "sm" })}
                >
                  {slideTypeName(type)}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="mt-10 flex flex-col gap-12">
          {SLIDE_TYPES.map((type, index) => (
            <DocSection key={type} type={type} position={index + 1} />
          ))}
        </div>
      </div>
    </main>
  );
}

// One slide-type section: icon + localized name + description, the four
// documentation blocks (goal / example / interactions / rules) and a
// representative graphical preview rendered from the real projector
// component with local-only example data (defaultData of the slide type —
// nothing is persisted or sent over the network).
function DocSection({ type, position }: { type: string; position: number }) {
  useLocale();
  const definition = getSlideDefinition(type);
  const components = getSlideComponents(type);
  const exampleSlide: EditorSlide = {
    id: `doc-${type}`,
    position,
    type,
    timerSeconds: isQuizCategory(type) ? 30 : null,
    // Deterministic composition element ids: this page is server-rendered,
    // and the default random ids would differ between the server HTML and
    // the client hydration render (hydration mismatch on data-element-id).
    data: definition?.defaultData(
      type === "content"
        ? { createId: (role) => `doc-example-${role}` }
        : undefined,
    ) ?? ({ type } as EditorSlide["data"]),
    speakerNotes: null,
    version: 0,
    imageId: null,
  };
  const Projector = components?.projector;
  return (
    <article id={`doc-${type}`} className="scroll-mt-20">
      <div className="flex items-center gap-2">
        <span className="text-primary">
          <SlideTypeIcon type={type} className="h-8 w-8" />
        </span>
        <div className="min-w-0">
          <h2 className="break-words text-2xl font-bold">{slideTypeName(type)}</h2>
          <p className="break-words text-sm text-ink-muted">{slideTypeDesc(type)}</p>
        </div>
      </div>
      <div className="mt-4 grid min-w-0 gap-4 lg:grid-cols-2">
        <dl className="flex min-w-0 flex-col gap-4">
          <DocBlock term={t("docs.goal")} text={t(`docs.${type}.goal` as StringKey)} />
          <DocBlock term={t("docs.example")} text={t(`docs.${type}.example` as StringKey)} />
          <DocBlock term={t("docs.interactions")} text={t(`docs.${type}.interactions` as StringKey)} />
          <DocBlock term={t("docs.rules")} text={t(`docs.${type}.rules` as StringKey)} />
        </dl>
        <figure className="min-w-0">
          <figcaption className="mb-2 text-sm font-semibold uppercase tracking-wide text-ink-muted">
            {t("docs.preview")}
          </figcaption>
          {Projector && (
            // Responsive example slide: the frame scrolls horizontally on
            // narrow screens instead of overflowing the page; inner content
            // wraps (min-w-0 + break-words on the wrapper, inherited by the
            // projected headings/paragraphs).
            <div className="overflow-x-auto rounded-card border border-line bg-canvas p-6">
              <div className="min-w-0 break-words">
                <Projector {...slidePreviewProps(exampleSlide, position)} />
              </div>
            </div>
          )}
        </figure>
      </div>
    </article>
  );
}

function DocBlock({ term, text }: { term: string; text: string }) {
  return (
    <div>
      <dt className="text-sm font-semibold uppercase tracking-wide text-ink-muted">{term}</dt>
      <dd className="mt-1 text-ink">{text}</dd>
    </div>
  );
}
