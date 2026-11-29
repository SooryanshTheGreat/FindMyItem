import { useEffect, useRef, useState } from 'react'
import { Upload, Sparkles, Loader2, X, Image as ImageIcon } from 'lucide-react'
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
  [ITEM_COLUMNS.PRIVATE_DETAILS]: '',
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
  const { user } = useAuth()
  const normalizedMode = normalizeEnum(mode, ITEM_TYPES) || ITEM_TYPES.LOST

  const [form, setForm] = useState(createInitialForm)
  const [fieldErrors, setFieldErrors] = useState({})
  const [imageFile, setImageFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [imageError, setImageError] = useState('')
  const [submitting, setSubmitting] = useState(false)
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

        <Input
          label="Campus Location"
          value={form.location}
          onChange={updateField('location')}
          placeholder="e.g. Main Library 2nd Floor"
          disabled={submitting}
        />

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
