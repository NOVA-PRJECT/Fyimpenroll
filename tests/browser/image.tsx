// Webpack fixtures use inline assets without the Next image optimization server.
export default function Image({ src, alt }: { src: string; alt: string }) {
  return <img src={src} alt={alt} />
}
