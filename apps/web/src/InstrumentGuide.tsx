import { appLabel } from "@financial-life/i18n";
import { useAppLanguage } from "./AppLanguage.tsx";
import { useEffect, useRef } from "react";
import { instrumentGuide } from "@financial-life/domain/instrument-guide";

export function InstrumentGuide({ fromForm, onBack }: { fromForm: boolean; onBack: () => void }) {
  const { t: appText } = useAppLanguage();
  const label = (text: string) => appLabel(appText, text);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return <article className="instrument-guide" aria-labelledby="instrument-guide-heading">
    <button className="text-button guide-link" type="button" onClick={onBack}>{fromForm ? appText("backToInstrumentForm") : appText("backToSettings")}</button>
    <h1 id="instrument-guide-heading" ref={heading} tabIndex={-1}>{appText("instrumentGuide")}</h1>
    <p>{label(instrumentGuide.introduction)}</p>
    {instrumentGuide.sections.map(({ title, description, example }) => <section key={title}>
      <h2>{label(title)}</h2>
      <p>{label(description)}</p>
      <p>{label(example.text)} <a href={example.url} target="_blank" rel="noreferrer">{label(example.label)}</a></p>
    </section>)}
    <section>
      <h2>{appText("choosingAnExposure")}</h2>
      <ul>{instrumentGuide.exposures.map(({ text, source }) => <li key={text}>
        {label(text)} {source && <a href={source.url} target="_blank" rel="noreferrer">{label(source.label)}</a>}
      </li>)}</ul>
    </section>
  </article>;
}
