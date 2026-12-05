import { useState } from 'react'
import { photos } from './data'
import { PhotoLightbox } from './PhotoLightbox'

export function PhotosPage() {
  const [lightbox, setLightbox] = useState<string | null>(null)

  return (
    <div className="pageContainer photosContainer">
      <div className="photosIntroduction">
        <div className="masonryGrid">
          {photos.map((photo, i) => (
            <div key={i} className="masonryItem" onClick={() => setLightbox(photo.src)}>
              <div className="imageWrapper">
                <img src={photo.src} alt={photo.caption} loading="lazy" />
              </div>
              <p className="caption">{photo.caption}</p>
            </div>
          ))}
        </div>
      </div>
      {lightbox && (
        <PhotoLightbox src={lightbox} onClose={() => setLightbox(null)} />
      )}
    </div>
  )
}
