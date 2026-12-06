import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { CheckCircle2, Clock, PackageCheck, Plus, Search, AlertTriangle } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '../lib/api'
import { formatDate } from '../utils'
import { Button } from '../components/common/Button'
import { Card } from '../components/common/Card'
import { Input } from '../components/common/Input'
import { Modal } from '../components/common/Modal'
import { CategoryIcon } from '../components/common/CategoryIcon'

const CATEGORIES = [
  'Electronics', 'Bags', 'ID Cards', 'Keys', 'Bottles',
  'Books', 'Wallets', 'Clothing', 'Accessories', 'Other',
]

export default function CustodianDropoffsPage() {
  const [items, setItems] = useState([])
  const [filter, setFilter] = useState('all')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  // Receive modal state
  const [receiveTarget, setReceiveTarget] = useState(null)
  const [receiveForm, setReceiveForm] = useState({
    shelfLocation: '',
    tagNumber: '',
    conditionNotes: '',
    photoUrl: '',
    hasPhysicalItem: false,
  })
  const [receiving, setReceiving] = useState(false)

  // Not-arrived modal state
  const [notArrivedTarget, setNotArrivedTarget] = useState(null)
  const [notArrivedNote, setNotArrivedNote] = useState('')
  const [savingNote, setSavingNote] = useState(false)

  // Walk-in modal state
  const [walkinOpen, setWalkinOpen] = useState(false)
  const [walkinForm, setWalkinForm] = useState({
    studentId: '',
    fullName: '',
    title: '',
    category: 'Electronics',
    description: '',
    location: '',
    shelfLocation: '',
    tagNumber: '',
    conditionNotes: '',
    hasPhysicalItem: false,
  })
  const [savingWalkin, setSavingWalkin] = useState(false)

  const loadDropoffs = useCallback(async () => {
    setLoading(true)
    setError('')
    const params = new URLSearchParams({ filter })
    if (search.trim()) params.set('search', search.trim())
    const res = await api.get(`/staff/dropoffs?${params.toString()}`)
    if (res.success) {
      setItems(res.data || [])
    } else {
      setError(res.error || 'Failed to load expected drop-offs.')
    }
    setLoading(false)
  }, [filter, search])

  useEffect(() => {
    const timer = setTimeout(loadDropoffs, 200)
    return () => clearTimeout(timer)
  }, [loadDropoffs])

  const openReceiveModal = (item) => {
    const suffix = item.dropoff_ref ? item.dropoff_ref.replace(/^DR-/, '') : item.id.slice(0, 6).toUpperCase()
    setReceiveTarget(item)
    setReceiveForm({
      shelfLocation: item.shelf_location || '',
      tagNumber: item.tag_number || `TAG-${suffix}`,
      conditionNotes: '',
      photoUrl: '',
      hasPhysicalItem: false,
    })
  }

  const handleReceiveSubmit = async (e) => {
    e.preventDefault()
    if (!receiveTarget || receiving) return
    setReceiving(true)
    const res = await api.post(`/staff/dropoffs/${receiveTarget.id}/receive`, receiveForm)
    setReceiving(false)
    if (!res.success) {
      toast.error(res.error || 'Failed to mark item as received.')
      return
    }
    const receiptId = res.data?.receipt_id
    toast.success(`Item received! Receipt: ${receiptId}`)
    setReceiveTarget(null)
    loadDropoffs()
  }

  const handleNotArrivedSubmit = async (e) => {
    e.preventDefault()
    if (!notArrivedTarget || savingNote) return
    setSavingNote(true)
    const res = await api.post(`/staff/dropoffs/${notArrivedTarget.id}/not-arrived`, {
      note: notArrivedNote || 'Not arrived at office yet',
    })
    setSavingNote(false)
    if (!res.success) {
      toast.error(res.error || 'Failed to save note.')
      return
    }
    toast.success('Noted as not arrived yet.')
    setNotArrivedTarget(null)
    setNotArrivedNote('')
    loadDropoffs()
  }

  const handleWalkinSubmit = async (e) => {
    e.preventDefault()
    if (savingWalkin) return
    setSavingWalkin(true)
    const res = await api.post('/staff/dropoffs/receive-walkin', walkinForm)
    setSavingWalkin(false)
    if (!res.success) {
      toast.error(res.error || 'Failed to receive walk-in item.')
      return
    }
    toast.success(`Walk-in item received! Receipt: ${res.data?.receipt_id}`)
    setWalkinOpen(false)
    setWalkinForm({
      studentId: '',
      fullName: '',
      title: '',
      category: 'Electronics',
      description: '',
      location: '',
      shelfLocation: '',
      tagNumber: '',
      conditionNotes: '',
      hasPhysicalItem: false,
    })
    loadDropoffs()
  }

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <PackageCheck className="h-6 w-6 text-primary-600 dark:text-primary-400" />
            Expected drop-offs
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
            Verify physical items handed in at the Security Office, assign shelf &amp; tag, and issue receipts.
          </p>
        </div>
        <Button onClick={() => setWalkinOpen(true)} className="gap-1.5">
          <Plus className="h-4 w-4" />
          Receive without reference code
        </Button>
      </div>

      <Card className="p-4">
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
          <div className="flex gap-2">
            {[
              { id: 'all', label: 'All' },
              { id: 'today', label: 'Due Today' },
              { id: 'overdue', label: 'Overdue' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                  filter === tab.id
                    ? 'bg-primary-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ref code, finder name, student ID..."
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 pl-9 pr-3 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500 dark:text-slate-400">Loading expected drop-offs...</Card>
      ) : error ? (
        <Card className="p-6 text-sm text-red-600 dark:text-red-400">{error}</Card>
      ) : items.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
          No awaiting drop-offs match this filter.
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4">
          {items.map((item) => (
            <Card key={item.id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-4">
                <div className="h-16 w-16 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 shrink-0 flex items-center justify-center">
                  {item.photo_url ? (
                    <img src={item.photo_url} alt={item.title} className="h-full w-full object-cover" />
                  ) : (
                    <CategoryIcon category={item.category} size={32} />
                  )}
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold px-2 py-0.5 rounded bg-primary-100 dark:bg-primary-900/50 text-primary-800 dark:text-primary-200">
                      {item.dropoff_ref || 'NO-REF'}
                    </span>
                    <Link
                      to={`/item/${item.id}`}
                      className="font-semibold text-slate-900 dark:text-white hover:underline"
                    >
                      {item.title}
                    </Link>
                    {item.overdue && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300">
                        <AlertTriangle className="h-3 w-3" />
                        Overdue
                      </span>
                    )}
                    {item.related_lost_item_id && (
                      <Link
                        to={`/item/${item.related_lost_item_id}`}
                        className="inline-flex items-center text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200 hover:underline"
                      >
                        Reported against lost item #{item.related_lost_item_id.slice(0, 8)}
                      </Link>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Finder: <span className="font-medium">{item.finder_name}</span> ({item.masked_student_id}) · Reported:{' '}
                    {formatDate(item.created_at)}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" />
                    Deadline: {item.dropoff_deadline ? formatDate(item.dropoff_deadline) : 'N/A'}
                  </p>
                  {item.last_dropoff_note && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      Note: {item.last_dropoff_note}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2 shrink-0">
                <Button size="sm" onClick={() => openReceiveModal(item)} className="gap-1.5">
                  <CheckCircle2 className="h-4 w-4" />
                  Mark as received
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setNotArrivedTarget(item)
                    setNotArrivedNote(item.last_dropoff_note || '')
                  }}
                >
                  Not arrived
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Mark as Received Modal */}
      <Modal
        isOpen={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title={`Receive Item (${receiveTarget?.dropoff_ref || ''})`}
      >
        <form onSubmit={handleReceiveSubmit} className="space-y-4">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Receiving <strong>{receiveTarget?.title}</strong> into office custody.
          </p>
          <Input
            label="Shelf Location"
            required
            placeholder="e.g. Rack B - Shelf 3"
            value={receiveForm.shelfLocation}
            onChange={(e) => setReceiveForm((p) => ({ ...p, shelfLocation: e.target.value }))}
          />
          <Input
            label="Tag Number"
            required
            placeholder="e.g. TAG-7K2M9Q"
            value={receiveForm.tagNumber}
            onChange={(e) => setReceiveForm((p) => ({ ...p, tagNumber: e.target.value }))}
          />
          <Input
            label="Condition Notes"
            placeholder="e.g. Minor scratches on case, charger included"
            value={receiveForm.conditionNotes}
            onChange={(e) => setReceiveForm((p) => ({ ...p, conditionNotes: e.target.value }))}
          />
          <Input
            label="Optional Intake Photo URL"
            placeholder="https://..."
            value={receiveForm.photoUrl}
            onChange={(e) => setReceiveForm((p) => ({ ...p, photoUrl: e.target.value }))}
          />
          <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              required
              checked={receiveForm.hasPhysicalItem}
              onChange={(e) => setReceiveForm((p) => ({ ...p, hasPhysicalItem: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300 text-primary-600"
            />
            <span>I have the physical item</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setReceiveTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={receiving}>
              {receiving ? 'Receiving...' : 'Confirm Receipt'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Not Arrived Modal */}
      <Modal
        isOpen={Boolean(notArrivedTarget)}
        onClose={() => setNotArrivedTarget(null)}
        title="Mark Not Arrived"
      >
        <form onSubmit={handleNotArrivedSubmit} className="space-y-4">
          <Input
            label="Note"
            placeholder="e.g. Finder called, will drop off tomorrow"
            value={notArrivedNote}
            onChange={(e) => setNotArrivedNote(e.target.value)}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setNotArrivedTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingNote}>
              {savingNote ? 'Saving...' : 'Save Note'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Walk-in Receive Modal */}
      <Modal
        isOpen={walkinOpen}
        onClose={() => setWalkinOpen(false)}
        title="Receive without reference code"
      >
        <form onSubmit={handleWalkinSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Finder Student / Staff ID"
              required
              placeholder="e.g. STU-2026-001"
              value={walkinForm.studentId}
              onChange={(e) => setWalkinForm((p) => ({ ...p, studentId: e.target.value }))}
            />
            <Input
              label="Finder Full Name (if no account)"
              placeholder="Optional if registered"
              value={walkinForm.fullName}
              onChange={(e) => setWalkinForm((p) => ({ ...p, fullName: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Item Title"
              required
              value={walkinForm.title}
              onChange={(e) => setWalkinForm((p) => ({ ...p, title: e.target.value }))}
            />
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-200 mb-1">
                Category
              </label>
              <select
                value={walkinForm.category}
                onChange={(e) => setWalkinForm((p) => ({ ...p, category: e.target.value }))}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-slate-900 dark:text-white"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            </div>
          </div>
          <Input
            label="Location Found"
            required
            value={walkinForm.location}
            onChange={(e) => setWalkinForm((p) => ({ ...p, location: e.target.value }))}
          />
          <Input
            label="Description"
            required
            value={walkinForm.description}
            onChange={(e) => setWalkinForm((p) => ({ ...p, description: e.target.value }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Shelf Location"
              required
              placeholder="e.g. Rack A - Shelf 1"
              value={walkinForm.shelfLocation}
              onChange={(e) => setWalkinForm((p) => ({ ...p, shelfLocation: e.target.value }))}
            />
            <Input
              label="Tag Number (optional)"
              placeholder="Auto-generated if blank"
              value={walkinForm.tagNumber}
              onChange={(e) => setWalkinForm((p) => ({ ...p, tagNumber: e.target.value }))}
            />
          </div>
          <Input
            label="Condition Notes"
            value={walkinForm.conditionNotes}
            onChange={(e) => setWalkinForm((p) => ({ ...p, conditionNotes: e.target.value }))}
          />
          <label className="flex items-center gap-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              required
              checked={walkinForm.hasPhysicalItem}
              onChange={(e) => setWalkinForm((p) => ({ ...p, hasPhysicalItem: e.target.checked }))}
              className="h-4 w-4 rounded border-slate-300 text-primary-600"
            />
            <span>I have the physical item</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setWalkinOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingWalkin}>
              {savingWalkin ? 'Saving...' : 'Log & Receive'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}
