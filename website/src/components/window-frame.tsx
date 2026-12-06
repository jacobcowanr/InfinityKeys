import Image from "next/image";

type FrameProps = {
  src: string;
  alt: string;
  width: number;
  height: number;
  title: string;
  caption?: string;
  priority?: boolean;
  sizes: string;
  className?: string;
};

export function WindowFrame({
  src,
  alt,
  width,
  height,
  title,
  caption,
  priority,
  sizes,
  className,
}: FrameProps) {
  return (
    <figure className={className ? `window ${className}` : "window"}>
      <div className="window-chrome" aria-hidden="true">
        <span className="dots">
          <i />
          <i />
          <i />
        </span>
        <span>{title}</span>
      </div>
      <Image src={src} alt={alt} width={width} height={height} sizes={sizes} priority={priority} />
      {caption ? <figcaption>{caption}</figcaption> : null}
    </figure>
  );
}
