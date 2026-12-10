import type { ImgHTMLAttributes } from "react";
import { useImageSrc } from "./ops";

export function Img({ url, ...rest }: { url: string } & Omit<ImgHTMLAttributes<HTMLImageElement>, "src">) {
  const src = useImageSrc(url);
  return src ? <img src={src} {...rest} /> : <span className={rest.className} style={rest.style} />;
}
