import { useEffect, useRef, useState } from 'react'
import { Upload, Sparkles, Loader2, X, Image as ImageIcon, ShieldAlert, Building2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../demo/demoAuth.js'
import {
  reportLostItem,
  reportFoundItem,
  validateImageFile,
} from '../../services/itemService.js'
import { ITEM_COLUMNS, ITEM_TYPES, normalizeEnum } from '../../utils/dbContract.js'
import { generateMatchesForItem } from '../../services/matchingService.js'
import { Input } from '../common/Input'
import { Card } from '../common/Card'

const ITEM_CATEGORIES = [
  'Electronics',
  'Bags',
  'ID Cards',
  'Keys',
  'Bottles',
  'Books',
  'Wallets',
  'Clothing',
  'Accessories',
  'Other',
]

const createInitialForm = () => ({
  title: '',
  category: 'Electronics',
  description: '',
  colour: '',
  brand: '',
  incident_date: new Date().toISOString().slice(0, 10),
  location: '',
  reporter_student_id: '',
  [ITEM_COLUMNS.PRIVATE_DETAILS]: '',
  reward_amount_inr: '',
  reward_note: '',
})

/**
 * Lost / Found item reporting form with client-side image validation,
 * image preview, Supabase upload, and automatic match generation.
 */
export function ReportItemForm({
  mode = ITEM_TYPES.LOST,
  matchThreshold = 40,
  onCreated,
  onMatchesReady,
}) {
  const { user, profile } = useAuth()
  const normalizedMode = normalizeEnum(mode, ITEM_TYPES) || ITEM_TYPES.LOST

  const [form, setForm] = useState(createInitialForm)

  useEffect(() => {
    if (profile?.student_id) {
      setForm((prev) =>
        prev.reporter_student_id ? prev : { ...prev, reporter_student_id: profile.student_id }
      )
    }
  }, [profile?.student_id])
  const [fieldErrors, setFieldErrors] = useState({})
  const [imageFile, setImageFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [imageError, setImageError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submittedReport, setSubmittedReport] = useState(null)
  // Ref guard: two clicks in the same tick both see `submitting === false`,
  // because React state updates are asynchronous.
  const submittingRef = useRef(false)

  useEffect(() => {
    if (!imageFile) {
      setPreviewUrl('')
      return undefined
    }
    const objectUrl = URL.createObjectURL(imageFile)
    setPreviewUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [imageFile])

  const updateField = (key) => (e) => {
    const value = e.target.value
    setForm((prev) => ({ ...prev, [key]: value }))
    if (fieldErrors[key]) {
      setFieldErrors((prev) => ({ ...prev, [key]: '' }))
    }
  }

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0] || null
    if (!selected) return

    const validation = validateImageFile(selected)
    if (!validation.valid) {
      const message = validation.error?.message || 'Invalid image file.'
      setImageError(message)
      setImageFile(null)
      toast.error(message)
      e.target.value = ''
      return
    }

    setImageError('')
    setImageFile(selected)
  }

  const clearImage = () => {
    setImageFile(null)
    setImageError('')
  }

  const validateForm = () => {
    const errors = {}
    if (!form.title.trim() || form.title.trim().length < 2) {
      errors.title = 'Please enter a descriptive title (at least 2 characters).'
    }
    if (!form.category.trim()) {
      errors.category = 'Please select a category.'
    }
    if (form.incident_date && Number.isNaN(new Date(form.incident_date).getTime())) {
      errors.incident_date = 'Please provide a valid date.'
    }
    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleSubmit = async (e) => {
    if (e?.preventDefault) e.preventDefault()
    if (submittingRef.current) return

    if (!user?.id) {
      toast.error('Please sign in before submitting an item report.')
      return
    }

    if (!validateForm()) {
      toast.error('Please fix the highlighted form fields.')
      return
    }

    submittingRef.current = true
    setSubmitting(true)
    try {
      const submitFn = normalizedMode === ITEM_TYPES.FOUND
        ? reportFoundItem
        : reportLostItem

      const { data: createdItem, error } = await submitFn(form, {
        reporterId: user.id,
        imageFile,
      })

      if (error || !createdItem) {
        toast.error(error?.message || 'Unable to submit item report.')
        return
      }

      toast.success(
        `${normalizedMode === ITEM_TYPES.FOUND ? 'Found' : 'Lost'} item reported successfully.`
      )
      setSubmittedReport({
        id: createdItem.id,
        title: createdItem.title,
        mode: normalizedMode,
      })
      onCreated?.(createdItem)

      const {
        data: matches,
        meta,
        error: matchError,
      } = await generateMatchesForItem(createdItem, {
        threshold: matchThreshold,
        limit: 8,
      })

      if (matchError) {
        toast.warning(`Report saved, but matching failed: ${matchError.message}`)
        onMatchesReady?.({ item: createdItem, matches: [], meta: null })
      } else {
        const matchList = matches || []
        if (matchList.length > 0) {
          toast.success(`Found ${matchList.length} potential match(es)!`)
        } else {
          toast.info('Report saved. No close matches found yet.')
        }
        onMatchesReady?.({ item: createdItem, matches: matchList, meta })
      }

      setForm(createInitialForm())
      setImageFile(null)
      setImageError('')
      setFieldErrors({})
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <Card
      title={`Report ${normalizedMode === ITEM_TYPES.FOUND ? 'Found' : 'Lost'} Item`}
    >
      {submittedReport && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/50 p-4 text-xs text-[#132A2E] dark:text-[#F3EFEA] animate-fade-up">
          <Building2 className="h-5 w-5 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold text-sm">
              {submittedReport.mode === ITEM_TYPES.FOUND
                ? 'Next step: Drop off at the Campus Collection Office'
                : 'Privacy protected via the Campus Collection Office'}
            </p>
            <p className="leading-relaxed text-[#516266] dark:text-[#9BA4AC]">
              {submittedReport.mode === ITEM_TYPES.FOUND
                ? `Please take "${submittedReport.title}" to the Campus Collection Office (Lost & Found Desk). Handing it in at the desk keeps both your privacy and the owner's privacy secure — never share personal contact info directly.`
                : `Your report for "${submittedReport.title}" is saved. Once matched or found, please visit the Campus Collection Office (Lost & Found Desk) for a verified OTP handover — both parties' personal details stay private.`}
            </p>
          </div>
        </div>
      )}

      {normalizedMode === ITEM_TYPES.FOUND && (
        <div className="mb-5 flex items-start gap-3 rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/30 p-3.5 text-xs text-amber-950 dark:text-amber-200">
          <ShieldAlert className="h-4 w-4 shrink-0 text-accent-500 mt-0.5" />
          <p className="leading-relaxed">
            <strong>Return &amp; earn Karma:</strong> Returning found property to the Campus
            Collection Office is the right thing to do — you earn <strong>+100 Karma points</strong>{' '}
            and Campus Hero badges. Knowingly keeping someone else&apos;s lost property can result
            in disciplinary or legal action.
          </p>
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Item Title *"
          value={form.title}
          onChange={updateField('title')}
          placeholder="e.g. Black Sony WH-1000XM5 Headphones"
          disabled={submitting}
          error={fieldErrors.title}
        />

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
              Category *
            </label>
            <select
              value={form.category}
              onChange={updateField('category')}
              disabled={submitting}
              className="block w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 shadow-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-slate-100 dark:disabled:bg-slate-800"
            >
              {ITEM_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            {fieldErrors.category && (
              <p className="text-sm text-red-600">{fieldErrors.category}</p>
            )}
          </div>

          <Input
            label="Date"
            type="date"
            value={form.incident_date}
            onChange={updateField('incident_date')}
            disabled={submitting}
            error={fieldErrors.incident_date}
          />

          <Input
            label="Colour"
            value={form.colour}
            onChange={updateField('colour')}
            placeholder="e.g. Navy Blue, Matte Black"
            disabled={submitting}
          />

          <Input
            label="Brand"
            value={form.brand}
            onChange={updateField('brand')}
            placeholder="e.g. Apple, Hydro Flask, Sony"
            disabled={submitting}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Campus Location"
            value={form.location}
            onChange={updateField('location')}
            placeholder="e.g. Main Library 2nd Floor"
            disabled={submitting}
          />
          <Input
            label="Student / Staff ID *"
            value={form.reporter_student_id}
            onChange={updateField('reporter_student_id')}
            placeholder="e.g. 12204567 or STF-204"
            disabled={submitting}
            required
          />
        </div>

        <div className="space-y-1.5">
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
            Description
          </label>
          <textarea
            rows={3}
            value={form.description}
            onChange={updateField('description')}
            disabled={submitting}
            placeholder="Distinguishing marks, stickers, case colour, scratches..."
            className="block w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 shadow-sm placeholder-slate-400 dark:placeholder-slate-500 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-slate-100 dark:disabled:bg-slate-800"
          />
        </div>

        {normalizedMode === ITEM_TYPES.FOUND && (
          <Input
            label="Private Verification Details (visible only to staff)"
            value={form[ITEM_COLUMNS.PRIVATE_DETAILS]}
            onChange={updateField(ITEM_COLUMNS.PRIVATE_DETAILS)}
            placeholder="e.g. Lock screen photo, engraving, contents inside"
            disabled={submitting}
          />
        )}

        {normalizedMode === ITEM_TYPES.LOST && (
          <div className="rounded-xl border border-[#E7E1D8] dark:border-[#2A3038] bg-[#FAF8F5] dark:bg-[#121518] p-4 space-y-3">
            <div>
              <p className="text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                Offer a Small Prize / Thank-You Reward (Optional)
              </p>
              <p className="text-xs text-[#516266] dark:text-[#9BA4AC]">
                Pledge a small prize (up to Rs 5000) for whoever finds and returns your item. The
                platform never holds money; settled directly after verified desk handover.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {[100, 250, 500, 1000].map((amt) => {
                const selected = String(form.reward_amount_inr) === String(amt)
                return (
                  <button
                    key={amt}
                    type="button"
                    disabled={submitting}
                    onClick={() =>
                      setForm((prev) => ({
                        ...prev,
                        reward_amount_inr: selected ? '' : String(amt),
                      }))
                    }
                    className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors ${
                      selected
                        ? 'bg-accent-500 text-white'
                        : 'border border-[#D6CFC4] dark:border-[#363D47] bg-white dark:bg-[#1A1E23] text-[#132A2E] dark:text-[#F3EFEA] hover:border-accent-500'
                    }`}
                  >
                    Rs {amt}
                  </button>
                )
              })}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Input
                label="Prize Amount (INR, max 5000)"
                type="number"
                min="0"
                max="5000"
                value={form.reward_amount_inr}
                onChange={updateField('reward_amount_inr')}
                placeholder="e.g. 500"
                disabled={submitting}
              />
              <Input
                label="Prize Note (optional)"
                value={form.reward_note}
                onChange={updateField('reward_note')}
                placeholder="e.g. Coffee treat or cash at desk"
                disabled={submitting}
              />
            </div>
          </div>
        )}

        <div className="space-y-2">
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
            Item Photo (Optional)
          </label>

          {previewUrl ? (
            <div className="relative inline-block overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
              <img
                src={previewUrl}
                alt="Selected item preview"
                className="h-36 w-48 object-cover"
              />
              <button
                type="button"
                onClick={clearImage}
                disabled={submitting}
                aria-label="Remove selected image"
                className="absolute right-1.5 top-1.5 rounded-full bg-slate-900/75 p-1 text-white hover:bg-slate-900 disabled:opacity-50"
              >
                <X className="h-3.5 w-3.5" />
              </button>
              <div className="flex items-center gap-1.5 border-t border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151E30] px-2.5 py-1 text-xs text-slate-600 dark:text-slate-300">
                <ImageIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="truncate max-w-[10rem]">{imageFile?.name}</span>
              </div>
            </div>
          ) : (
            <label
              className={`flex cursor-pointer items-center gap-2 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 p-3 text-sm text-slate-600 dark:text-slate-300 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 ${
                submitting ? 'pointer-events-none opacity-60' : ''
              }`}
            >
              <Upload className="h-4 w-4 shrink-0 text-primary-600" />
              <span>Upload photo (JPEG, PNG, WebP, GIF · max 5 MB)</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                className="hidden"
                disabled={submitting}
                onChange={handleFileChange}
              />
            </label>
          )}

          {imageError && (
            <p className="text-sm text-red-600">{imageError}</p>
          )}
        </div>

        {/*
          A native submit button: `Button` hard-codes `type="button"`, so using it
          here meant the <form> onSubmit never fired and Enter did not submit.
        */}
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary-600 px-4 text-base font-medium text-white transition-colors hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Submitting & Finding Matches...
            </>
          ) : (
            <>
              <Sparkles className="h-4 w-4" />
              Submit Report & Find Matches
            </>
          )}
        </button>
      </form>
    </Card>
  )
}

export default ReportItemForm
