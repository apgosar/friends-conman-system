'use client'

import { Paperclip } from 'lucide-react'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { EmptyState, Table } from '@/components/ui'
import { canOpenFile } from '@/lib/authz'
import { commStatusBadge, commStatusLabel } from '@/lib/status'
import { formatDateTime } from '@/lib/format'
import { getAttachments, messageMilestone, pdfViewUrl, stripAttachmentBlock } from '@/lib/comms-content'
import MessageDetailsModal from '@/components/comms/MessageDetailsModal'
const GROUP_WINDOW_MS = 60_000
const CHANNEL_ORDER = ['EMAIL', 'WHATSAPP']

type LogGroup = { key: string; createdAt: any; type: string; saleId: string; messageContent: string | null; logs: any[] }

// The same message goes out as one log row per channel. Merge those rows into one entry.
function groupLogs(logs: any[]): LogGroup[] {
  const groups: LogGroup[] = []
  for (const log of logs) {
    const t = new Date(log.createdAt).getTime()
    const g = groups.find(
      (x) =>
        x.type === log.type &&
        x.messageContent === log.messageContent &&
        x.logs[0].buyerId === log.buyerId &&
        !x.logs.some((l) => l.channel === log.channel) &&
        Math.abs(new Date(x.createdAt).getTime() - t) <= GROUP_WINDOW_MS,
    )
    if (g) g.logs.push(log)
    else groups.push({ key: log.id, createdAt: log.createdAt, type: log.type, saleId: log.saleId, messageContent: log.messageContent, logs: [log] })
  }
  groups.forEach((g) => g.logs.sort((a, b) => CHANNEL_ORDER.indexOf(a.channel) - CHANNEL_ORDER.indexOf(b.channel)))
  return groups
}

export default function CommunicationLogTable({ logs }: { logs: any[] }) {
  const router = useRouter()
  const { data: session } = useSession()
  const [selected, setSelected] = useState<LogGroup | null>(null)
  const groups = groupLogs(logs ?? [])

  if (!logs || logs.length === 0) return <EmptyState>No communications logged yet.</EmptyState>

  return (
    <>
      <Table flush>
        <thead>
          <tr><th>Date</th><th>Channel</th><th>Type</th><th>Milestone</th><th>Content Snippet</th></tr>
        </thead>
        <tbody>
          {groups.map((log) => {
            const milestoneName = messageMilestone(log.messageContent) ?? '—'
            const documents = getAttachments(log.logs[0]) // the receipt, demand letter, certificate... each opens in a new tab
            const fullText = log.messageContent ? stripAttachmentBlock(log.messageContent).trim() : '' // shown whole on hover; a click opens the details
            const snippet = fullText ? fullText.split('MILESTONE:')[0].trim().substring(0, 50) + '...' : '—'
            return (
              <tr key={log.key} onClick={() => setSelected(log)} className="cursor-pointer">
                <td>{log.createdAt ? formatDateTime(log.createdAt) : '—'}</td>
                <td>
                  <div className="flex gap-2">
                    {log.logs.map((l: any) => <span key={l.id} className={`badge ${commStatusBadge(l.status)}`} title={commStatusLabel(l.status)}>{l.channel}</span>)}
                  </div>
                </td>
                <td>
                  <div className="flex flex-col gap-1">
                    <span>{log.type.replace(/_/g, ' ')}</span>
                    {documents.map((a, i) => canOpenFile(session?.user?.role, a.path) ? (
                      <a key={i} href={pdfViewUrl(a.path)} target="_blank" rel="noreferrer" className="link-btn inline-flex items-center gap-1 nowrap" onClick={(e) => e.stopPropagation()}>
                        <Paperclip size={14} /> {a.label}
                      </a>
                    ) : (
                      <span key={i} className="text-muted inline-flex items-center gap-1 nowrap"><Paperclip size={14} /> {a.label}</span>
                    ))}
                  </div>
                </td>
                <td>{milestoneName}</td>
                <td className="text-muted truncate" style={{ maxWidth: 300 }} title={fullText || undefined}>{snippet}</td>
              </tr>
            )
          })}
        </tbody>
      </Table>

      {selected && <MessageDetailsModal logs={selected.logs} onClose={() => setSelected(null)} onChanged={() => router.refresh()} />}
    </>
  )
}
