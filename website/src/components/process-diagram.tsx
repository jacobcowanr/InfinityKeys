import Image from "next/image";

type ProcessDiagramProps = {
  id?: string;
  tag: string;
  title: string;
  summary: string;
  src: string;
  alt: string;
  width: number;
  height: number;
  variant?: "ink" | "paper";
};

export function ProcessDiagram({
  id,
  tag,
  title,
  summary,
  src,
  alt,
  width,
  height,
  variant = "ink",
}: ProcessDiagramProps) {
  return (
    <figure id={id} className={`process-diagram process-diagram-${variant}`}>
      <div className="process-diagram-head">
        <div className="process-diagram-copy">
          <span className="process-diagram-pill">{tag}</span>
          <h3>{title}</h3>
          <p>{summary}</p>
        </div>
        <a
          className="process-diagram-link"
          href={src}
          target="_blank"
          rel="noreferrer"
          aria-label={`Open ${title} diagram at full size`}
        >
          Full size ↗
        </a>
      </div>
      <div className="process-diagram-frame">
        <Image
          src={src}
          alt={alt}
          width={width}
          height={height}
          unoptimized
          className="process-diagram-img"
        />
      </div>
    </figure>
  );
}
