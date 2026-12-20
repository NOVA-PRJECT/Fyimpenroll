// Webpack fixtures use inline assets without the Next image optimization server.
export default function Image({ src, alt, style, width, height }: React.ImgHTMLAttributes<HTMLImageElement>) {
  return <img src={src} alt={alt} style={style} width={width} height={height} />
}
