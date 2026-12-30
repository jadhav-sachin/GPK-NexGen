import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowRightLeft, CheckCircle2, Lock, Play, Plus } from 'lucide-react'
import type { DepartmentTask } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { Field } from './Field'
import { LoadingState } from './LoadingState'
import { StatePanel } from './StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import type { LocaleKey } from '../lib/locale'

type DeptOption = {
  readonly departmentId: string
  readonly departmentName: string
}

export function DepartmentTasksPanel({
  grievanceId,
  accessToken,
  canManage,
  departments,
  onTaskChanged,
}: {
  grievanceId: string
  accessToken: string | null
  canManage: boolean
  departments: readonly DeptOption[]
  onTaskChanged?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [tasks, setTasks] = useState<DepartmentTask[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const [showCreate, setShowCreate] = useState(false)
  const [title, setTitle] = useState('')
  const [deptId, setDeptId] = useState('')
  const [owner, setOwner] = useState('')
  const [dependsOn, setDependsOn] = useState<string[]>([])

  const [transferTaskId, setTransferTaskId] = useState<string | null>(null)
  const [transferDeptId, setTransferDeptId] = useState('')
  const [transferReason, setTransferReason] = useState('')
  const [transferNote, setTransferNote] = useState('')

  const idemRef = useRef<Map<string, string>>(new Map())

  const loadTasks = useCallback(async () => {
    if (!accessToken) return
    setLoading(true)
    setError(null)
    const res = await callApi({ route: 'tasks', params: { id: grievanceId }, token: accessToken })
    setLoading(false)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    setTasks(res.data.data)
  }, [accessToken, grievanceId])

  useEffect(() => {
    void loadTasks()
  }, [loadTasks])

  function getIdemKey(op: string): string {
    let key = idemRef.current.get(op)
    if (!key) {
      key = crypto.randomUUID()
      idemRef.current.set(op, key)
    }
    return key
  }

  async function handleCreate() {
    if (!accessToken || !title.trim() || !deptId || busyId) return
    setBusyId('create')
    setError(null)
    const opKey = `create:${title.trim()}:${deptId}:${dependsOn.join(',')}`
    const res = await callApi({
      route: 'createTask',
      params: { id: grievanceId },
      token: accessToken,
      input: {
        title: title.trim(),
        departmentId: deptId,
        ...(owner.trim() ? { owner: owner.trim() } : {}),
        required: true,
        dependsOnTaskIds: dependsOn,
        idempotencyKey: getIdemKey(opKey),
      },
    })
    setBusyId(null)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    idemRef.current.delete(opKey)
    setTitle('')
    setOwner('')
    setDependsOn([])
    setShowCreate(false)
    await loadTasks()
    onTaskChanged?.()
  }

  async function handleStatus(task: DepartmentTask, nextStatus: 'IN_PROGRESS' | 'COMPLETED') {
    if (!accessToken || busyId) return
    setBusyId(task.taskId)
    setError(null)
    const opKey = `status:${task.taskId}:${task.version}:${nextStatus}`
    const res = await callApi({
      route: 'updateTaskStatus',
      params: { id: task.taskId },
      token: accessToken,
      input: {
        status: nextStatus,
        expectedVersion: task.version,
        idempotencyKey: getIdemKey(opKey),
      },
    })
    setBusyId(null)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    idemRef.current.delete(opKey)
    await loadTasks()
    onTaskChanged?.()
  }

  async function handleTransfer(task: DepartmentTask) {
    if (!accessToken || !transferDeptId || !transferReason.trim() || busyId) return
    setBusyId(task.taskId)
    setError(null)
    const opKey = `transfer:${task.taskId}:${task.version}:${transferDeptId}:${transferReason.trim()}`
    const res = await callApi({
      route: 'transferTask',
      params: { id: task.taskId },
      token: accessToken,
      input: {
        toDepartmentId: transferDeptId,
        reason: transferReason.trim(),
        ...(transferNote.trim() ? { progressNote: transferNote.trim() } : {}),
        expectedVersion: task.version,
        idempotencyKey: getIdemKey(opKey),
      },
    })
    setBusyId(null)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    idemRef.current.delete(opKey)
    setTransferTaskId(null)
    setTransferDeptId('')
    setTransferReason('')
    setTransferNote('')
    await loadTasks()
    onTaskChanged?.()
  }

  const taskById = new Map(tasks.map(tk => [tk.taskId, tk]))
  const deptNameById = new Map(departments.map(d => [d.departmentId, d.departmentName]))
  const dtFmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' })

  return (
    <section className="detail-card" aria-labelledby="ext-tasks-heading">
      <div className="detail-card-head" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem' }}>
        <h2 id="ext-tasks-heading">{t('extTasksTitle')}</h2>
        {canManage && (
          <ActionButton variant="secondary" onClick={() => setShowCreate(v => !v)}>
            <Plus size={14} aria-hidden />
            {t('extTaskAddCta')}
          </ActionButton>
        )}
      </div>

      {error && (
        <StatePanel tone="error" message={t(error.key)} requestId={error.requestId} referenceLabel={t('reference')} />
      )}

      {showCreate && canManage && (
        <div className="detail-action-block" style={{ marginBottom: '1rem', padding: '0.75rem', border: '1px solid var(--border)', borderRadius: '8px' }}>
          <Field htmlFor="ext-task-title" label={t('extTaskTitleLabel')}>
            <input id="ext-task-title" type="text" value={title} onChange={e => setTitle(e.target.value)} />
          </Field>
          <Field htmlFor="ext-task-dept" label={t('extTaskDeptLabel')}>
            <select id="ext-task-dept" value={deptId} onChange={e => setDeptId(e.target.value)}>
              <option value="">—</option>
              {departments.map(d => (
                <option key={d.departmentId} value={d.departmentId}>{d.departmentName} ({d.departmentId})</option>
              ))}
            </select>
          </Field>
          <Field htmlFor="ext-task-owner" label={t('extTaskOwnerLabel')}>
            <input id="ext-task-owner" type="text" value={owner} onChange={e => setOwner(e.target.value)} />
          </Field>
          {tasks.length > 0 && (
            <fieldset style={{ border: 'none', padding: 0, margin: '0.5rem 0' }}>
              <legend style={{ fontSize: '0.85rem', fontWeight: 600 }}>{t('extTaskDepsLabel')}</legend>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.25rem' }}>
                {tasks.map(tk => (
                  <label key={tk.taskId} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.85rem' }}>
                    <input
                      type="checkbox"
                      checked={dependsOn.includes(tk.taskId)}
                      onChange={e => {
                        setDependsOn(prev =>
                          e.target.checked ? [...prev, tk.taskId] : prev.filter(x => x !== tk.taskId),
                        )
                      }}
                    />
                    {tk.title}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
            <ActionButton disabled={Boolean(busyId) || !title.trim() || !deptId} onClick={() => void handleCreate()}>
              {t('extTaskAddCta')}
            </ActionButton>
            <ActionButton variant="secondary" onClick={() => setShowCreate(false)}>
              {t('extTaskCancelCta')}
            </ActionButton>
          </div>
        </div>
      )}

      {loading ? (
        <LoadingState label={t('extTasksTitle')} rows={2} />
      ) : tasks.length === 0 ? (
        <p className="detail-empty-timeline">{t('extTasksEmpty')}</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.75rem' }}>
          {tasks.map(task => {
            const statusKey = `extTaskStatus_${task.status}` as LocaleKey
            return (
              <li
                key={task.taskId}
                style={{
                  border: '1px solid var(--border)',
                  borderRadius: '8px',
                  padding: '0.75rem',
                  background: task.loopDetected ? 'rgba(180, 35, 24, 0.05)' : undefined,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <div>
                    <strong>{task.title}</strong>
                    <div style={{ fontSize: '0.85rem', opacity: 0.85 }}>
                      {deptNameById.get(task.departmentId) ?? task.departmentId}
                      {task.owner ? ` · ${task.owner}` : ''}
                    </div>
                  </div>
                  <span className="status-pill" data-tone={task.status === 'COMPLETED' ? 'ok' : task.status === 'LOOP_INTERVENTION' ? 'danger' : task.status === 'BLOCKED' ? 'warn' : 'action'}>
                    {task.status === 'BLOCKED' && <Lock size={12} aria-hidden />}
                    {task.status === 'COMPLETED' && <CheckCircle2 size={12} aria-hidden />}
                    {task.status === 'LOOP_INTERVENTION' && <AlertTriangle size={12} aria-hidden />}
                    {t(statusKey)}
                  </span>
                </div>

                {task.dependsOnTaskIds.length > 0 && (
                  <div style={{ fontSize: '0.82rem', marginTop: '0.35rem', opacity: 0.85 }}>
                    {t('extTaskBlockedBy')}: {task.dependsOnTaskIds.map(id => taskById.get(id)?.title ?? id).join(', ')}
                  </div>
                )}

                {task.loopDetected && (
                  <div role="status" style={{ fontSize: '0.85rem', marginTop: '0.4rem', color: 'var(--danger, #b42318)', fontWeight: 600 }}>
                    {t('extTaskLoopAlert')}
                  </div>
                )}

                {canManage && task.status !== 'COMPLETED' && (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
                    {task.status === 'OPEN' && (
                      <ActionButton variant="secondary" disabled={Boolean(busyId)} onClick={() => void handleStatus(task, 'IN_PROGRESS')}>
                        <Play size={13} aria-hidden />
                        {t('extTaskStartCta')}
                      </ActionButton>
                    )}
                    {(task.status === 'OPEN' || task.status === 'IN_PROGRESS') && (
                      <ActionButton disabled={Boolean(busyId)} onClick={() => void handleStatus(task, 'COMPLETED')}>
                        <CheckCircle2 size={13} aria-hidden />
                        {t('extTaskCompleteCta')}
                      </ActionButton>
                    )}
                    {task.status !== 'LOOP_INTERVENTION' && (
                      <ActionButton variant="secondary" disabled={Boolean(busyId)} onClick={() => setTransferTaskId(task.taskId)}>
                        <ArrowRightLeft size={13} aria-hidden />
                        {t('extTaskTransferCta')}
                      </ActionButton>
                    )}
                  </div>
                )}

                {transferTaskId === task.taskId && canManage && (
                  <div style={{ marginTop: '0.65rem', paddingTop: '0.65rem', borderTop: '1px solid var(--border)' }}>
                    <Field htmlFor={`tr-dept-${task.taskId}`} label={t('extTaskTransferToLabel')}>
                      <select id={`tr-dept-${task.taskId}`} value={transferDeptId} onChange={e => setTransferDeptId(e.target.value)}>
                        <option value="">—</option>
                        {departments
                          .filter(d => d.departmentId !== task.departmentId)
                          .map(d => (
                            <option key={d.departmentId} value={d.departmentId}>{d.departmentName} ({d.departmentId})</option>
                          ))}
                      </select>
                    </Field>
                    <Field htmlFor={`tr-reason-${task.taskId}`} label={t('extTaskTransferReasonLabel')}>
                      <input id={`tr-reason-${task.taskId}`} type="text" value={transferReason} onChange={e => setTransferReason(e.target.value)} />
                    </Field>
                    <Field htmlFor={`tr-note-${task.taskId}`} label={t('extTaskProgressNoteLabel')}>
                      <input id={`tr-note-${task.taskId}`} type="text" value={transferNote} onChange={e => setTransferNote(e.target.value)} />
                    </Field>
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.4rem' }}>
                      <ActionButton disabled={Boolean(busyId) || !transferDeptId || !transferReason.trim()} onClick={() => void handleTransfer(task)}>
                        {t('extTaskConfirmTransferCta')}
                      </ActionButton>
                      <ActionButton variant="secondary" onClick={() => setTransferTaskId(null)}>
                        {t('extTaskCancelCta')}
                      </ActionButton>
                    </div>
                  </div>
                )}

                {task.transfers && task.transfers.length > 0 && (
                  <details style={{ marginTop: '0.5rem', fontSize: '0.82rem' }}>
                    <summary>{t('extTaskTransfersHeading')} ({task.transfers.length})</summary>
                    <ul style={{ margin: '0.35rem 0 0', paddingLeft: '1.1rem' }}>
                      {task.transfers.map(tr => (
                        <li key={tr.transferId}>
                          {tr.fromDepartmentId} → {tr.toDepartmentId}: {tr.reason} ({dtFmt.format(new Date(tr.createdAt))})
                          {tr.loopDetected ? ' · LOOP' : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
