'use client'

import { ExternalLink, ZoomIn, ZoomOut } from 'lucide-react'
import { useState } from 'react'
import { Button, ButtonLink } from './Button'

/**
 * An uploaded picture or PDF shown inside the page, next to the fields someone fills in from it (see .viewer-split).
 * A picture can be enlarged and scrolled; a PDF opens in the browser's own viewer. A file that cannot be shown here (a phone
 * browser without a PDF viewer, a missing file) leaves the link that opens it in a new tab.
 * A PDF is framed only from an address that allows it: see the headers in next.config.ts.
 */
export function FileViewer({ url, title }: { url: string; title: string }) {
  const [enlarged, setEnlarged] = useState(false)
  const [failed, setFailed] = useState(false)
  const isPdf = /\.pdf$/i.test(url)
  const shown = !failed && (!isPdf || navigator.pdfViewerEnabled !== false)

  return (
    <section className="file-viewer" aria-label={title}>
      <div className="file-viewer-bar">
        <span className="font-semibold">{title}</span>
        <div className="row">
          {!isPdf && shown && (
            <Button size="sm" variant="ghost" aria-pressed={enlarged} onClick={() => setEnlarged(!enlarged)}>
              {enlarged ? <ZoomOut aria-hidden="true" /> : <ZoomIn aria-hidden="true" />} {enlarged ? 'Smaller' : 'Enlarge'}
            </Button>
          )}
          <ButtonLink href={url} target="_blank" rel="noreferrer" size="sm" variant="ghost" aria-label="Open in a new tab" title="Open in a new tab"><ExternalLink aria-hidden="true" /></ButtonLink>
        </div>
      </div>
      {!shown && <p className="file-viewer-note">This file cannot be shown here. Open it in a new tab</p>}
      {shown && isPdf && <iframe src={`${url}#navpanes=0&view=FitH`} title={title} className="file-viewer-frame" />}
      {shown && !isPdf && (
        <div className="file-viewer-scroll" data-scroll tabIndex={0} role="group" aria-label={`${title}, scroll to see all of it`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- a private file behind sign-in, not to be resized or cached by next/image */}
          <img src={url} alt={title} className={enlarged ? 'is-enlarged' : undefined} onError={() => setFailed(true)} />
        </div>
      )}
    </section>
  )
}
