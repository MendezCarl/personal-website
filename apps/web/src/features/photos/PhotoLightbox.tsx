import { useEffect } from 'react'

export function PhotoLightbox({ src, onClose }: { src: string; onClose: () => void }) {
  useEffect(() => {
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = '' }
  }, [])

  return (
    <div className="lightbox" onClick={onClose}>
      <img src={src} alt="" className="lightboxImg" />
    </div>
  )
}
