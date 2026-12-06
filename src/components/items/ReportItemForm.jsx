import { useEffect, useRef, useState } from 'react'
import { Upload, Sparkles, Loader2, X, Image as ImageIcon, ShieldAlert, Building2, UserPlus, CheckCircle2 } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../demo/demoAuth.js'
import { api } from '../../lib/api.js'
import { maskStudentId } from '../../utils/maskStudentId.js'
import {
  reportLostItem,
  reportFoundItem,
  uploadItemImage,
  validateImageFile,
} from '../../services/itemService.js'
import { ITEM_COLUMNS, ITEM_TYPES, normalizeEnum } from '../../utils/dbContract.js'
import { generateMatchesForItem } from '../../services/matchingService.js'
import { Input } from '../common/Input'
import { Card } from '../common/Card'
import { CategoryIcon } from '../common/CategoryIcon'
import { SceneBackground } from '../common/SceneBackground'
import { PhoneRequiredGate } from '../common/PhoneRequiredGate'
import { DropoffGuidanceCard } from './DropoffGuidanceCard'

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
  const [confirmedGenuine, setConfirmedGenuine] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submittedReport, setSubmittedReport] = useState(null)
  const [reportOnBehalf, setReportOnBehalf] = useState(false)
  const [behalfStudentId, setBehalfStudentId] = useState('')
  const [behalfFullName, setBehalfFullName] = useState('')
  const [lookupState, setLookupState] = useState({
    loading: false,
    checkedId: '',
    foundAccount: false,
    fullName: '',
    error: '',
  })
  const isStaff = ['custodian', 'admin'].includes(String(profile?.role || '').toLowerCase())
  // Ref guard: two clicks in the same tick both see `submitting === false`,
  // because React state updates are asynchronous.
  const submittingRef = useRef(false)

  useEffect(() => {
    if (!isStaff || !reportOnBehalf) {
      setLookupState({ loading: false, checkedId: '', foundAccount: false, fullName: '', error: '' })
      return undefined
    }
    const sid = behalfStudentId.trim()
    if (sid.length < 4) {
      setLookupState({ loading: false, checkedId: '', foundAccount: false, fullName: '', error: '' })
      return undefined
    }
    let active = true
    setLookupState((prev) => ({ ...prev, loading: true, error: '' }))
    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/staff/student-lookup?studentId=${encodeURIComponent(sid)}`)
        if (!active) return
        if (res.success && res.data) {
          setLookupState({
            loading: false,
            checkedId: sid,
            foundAccount: Boolean(res.data.found_account),
            fullName: res.data.full_name || '',
            error: '',
          })
          if (!res.data.found_account && res.data.full_name) {
            setBehalfFullName((prev) => prev || res.data.full_name)
          }
        } else {
          setLookupState({
            loading: false,
            checkedId: sid,
            foundAccount: false,
            fullName: '',
            error: res.error || 'Could not look up Student ID.',
          })
        }
      } catch (err) {
        if (!active) return
        setLookupState({
          loading: false,
          checkedId: sid,
          foundAccount: false,
          fullName: '',
          error: err?.message || 'Lookup failed.',
        })
      }
    }, 350)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [isStaff, reportOnBehalf, behalfStudentId])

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
    const title = form.title.trim()
    const desc = form.description.trim()
    const loc = form.location.trim()
    if (!title || title.length < 3 || title.length > 120) {
      errors.title = 'Please enter a descriptive title (3–120 characters).'
    } else if (/(https?:\/\/|www\.|[a-z0-9-]+\.(com|org|net|edu|in|io)(\/|\s|$))/i.test(title)) {
      errors.title = 'Links and URLs are not allowed in the item title.'
    }
    if (!form.category.trim()) {
      errors.category = 'Please select a category.'
    }
    if (!desc || desc.length < 10 || desc.length > 2000) {
      errors.description = 'Please enter a description (10–2000 characters).'
    }
    if (!loc || loc.length < 2 || loc.length > 120) {
      errors.location = 'Please enter where the item was lost or found (2–120 characters).'
    }
    if (form.incident_date) {
      const parsed = new Date(form.incident_date)
      const todayEnd = new Date()
      todayEnd.setHours(23, 59, 59, 999)
      if (Number.isNaN(parsed.getTime())) {
        errors.incident_date = 'Please provide a valid date.'
      } else if (parsed.getTime() > todayEnd.getTime()) {
        errors.incident_date = 'Date cannot be in the future.'
      }
    }
    if (!confirmedGenuine) {
      errors.confirmedGenuine = 'Please confirm that this report is genuine.'
    }
    if (isStaff && reportOnBehalf) {
      const sid = behalfStudentId.trim()
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{2,30}[A-Za-z0-9]$/.test(sid)) {
        errors.behalfStudentId = 'Enter a valid Student / Staff ID (4-32 letters, numbers, hyphens, or underscores).'
      }
      if (!lookupState.foundAccount && behalfFullName.trim().length < 2) {
        errors.behalfFullName = 'Enter the person’s full name (at least 2 characters).'
      }
    }
    setFieldErrors(errors)
    return Object.keys(errors).length === 0
  }

  const handleSubmit = async (e) => {
    if (e?.preventDefault) e.preventDefault()
    if (submittingRef.current) return
    setSubmitError('')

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
      let createdItem = null
      let error = null

      if (isStaff && reportOnBehalf) {
        let photoUrl = null
        if (imageFile) {
          const uploadRes = await uploadItemImage(imageFile, {
            userId: user.id,
            itemType: normalizedMode,
          })
          if (uploadRes.error) {
            error = uploadRes.error
          } else {
            photoUrl = uploadRes.data?.publicUrl || null
          }
        }
        if (!error) {
          const res = await api.post('/staff/items/on-behalf', {
            studentId: behalfStudentId.trim(),
            fullName: lookupState.foundAccount ? lookupState.fullName : behalfFullName.trim(),
            type: normalizedMode,
            category: form.category,
            title: form.title,
            description: form.description,
            color: form.colour,
            brand: form.brand,
            dateLostOrFound: form.incident_date,
            location: form.location,
            hiddenDetails: form[ITEM_COLUMNS.PRIVATE_DETAILS],
            photoUrl,
            rewardAmountInr: form.reward_amount_inr || null,
            rewardNote: form.reward_note || null,
          })
          if (res.success && res.data?.item) {
            createdItem = res.data.item
          } else {
            error = { message: res.error || 'Unable to submit on-behalf report.' }
          }
        }
      } else {
        const submitFn = normalizedMode === ITEM_TYPES.FOUND
          ? reportFoundItem
          : reportLostItem

        const res = await submitFn(form, {
          reporterId: user.id,
          imageFile,
        })
        createdItem = res.data
        error = res.error
      }

      if (error || !createdItem) {
        const msg = error?.message || 'Unable to submit item report.'
        setSubmitError(msg)
        toast.error(msg)
        return
      }

      toast.success(
        `${normalizedMode === ITEM_TYPES.FOUND ? 'Found' : 'Lost'} item reported successfully.`
      )
      setSubmittedReport({
        id: createdItem.id,
        title: createdItem.title,
        mode: normalizedMode,
        dropoff_ref: createdItem.dropoff_ref,
        dropoff_deadline: createdItem.dropoff_deadline,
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
      setConfirmedGenuine(false)
      setSubmitError('')
      setReportOnBehalf(false)
      setBehalfStudentId('')
      setBehalfFullName('')
      setLookupState({ loading: false, checkedId: '', foundAccount: false, fullName: '', error: '' })
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <div className="relative">
      <SceneBackground scene="bench" intensity="faint" />
      <PhoneRequiredGate userId={user?.id}>
      <Card
        className="relative z-10"
        title={`Report ${normalizedMode === ITEM_TYPES.FOUND ? 'Found' : 'Lost'} Item`}
      >
      {submittedReport && (
        submittedReport.mode === ITEM_TYPES.FOUND ? (
          <div className="mb-6 animate-fade-up">
            <DropoffGuidanceCard item={submittedReport} />
          </div>
        ) : (
          <div className="mb-5 flex items-start gap-3 rounded-xl border border-primary-300 dark:border-primary-700 bg-primary-50 dark:bg-primary-950/50 p-4 text-xs text-[#132A2E] dark:text-[#F3EFEA] animate-fade-up">
            <Building2 className="h-5 w-5 shrink-0 text-primary-600 dark:text-primary-400 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold text-sm">Privacy protected via the Campus Collection Office</p>
              <p className="leading-relaxed text-[#516266] dark:text-[#9BA4AC]">
                {`Your report for "${submittedReport.title}" is saved. Once matched or found, please visit the Campus Collection Office (Lost & Found Desk) for a verified OTP handover — both parties' personal details stay private.`}
              </p>
            </div>
          </div>
        )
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
      <div className="mb-5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/50 p-3.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
        Please report honestly. False lost reports and fake claims waste volunteers&apos; time and can keep items from their real owners. All reports and claims are logged, and false ones can lead to account suspension and referral to campus authorities.
      </div>
      <form onSubmit={handleSubmit} className="space-y-4">
        {isStaff && (
          <div className="rounded-xl border border-primary-200 dark:border-primary-800 bg-primary-50/70 dark:bg-primary-950/30 p-4 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <span className="flex items-center gap-2 text-sm font-semibold text-[#132A2E] dark:text-[#F3EFEA]">
                <UserPlus className="h-4 w-4 text-primary-600 dark:text-primary-400" />
                Report for someone else
              </span>
              <input
                type="checkbox"
                checked={reportOnBehalf}
                disabled={submitting}
                onChange={(e) => setReportOnBehalf(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
              />
            </label>
            {reportOnBehalf && (
              <div className="space-y-3 pt-1">
                <Input
                  label="Student / Staff Registration ID *"
                  value={behalfStudentId}
                  onChange={(e) => {
                    setBehalfStudentId(e.target.value)
                    if (fieldErrors.behalfStudentId) setFieldErrors((p) => ({ ...p, behalfStudentId: '' }))
                  }}
                  placeholder="e.g. 12622756 or STU-2026-001"
                  disabled={submitting}
                  error={fieldErrors.behalfStudentId}
                />
                {lookupState.loading && (
                  <p className="text-xs text-[#516266] dark:text-[#9BA4AC] flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Looking up registration ID...
                  </p>
                )}
                {!lookupState.loading && lookupState.error && (
                  <p className="text-xs text-red-600 dark:text-red-400">{lookupState.error}</p>
                )}
                {!lookupState.loading && !lookupState.error && lookupState.checkedId && (
                  lookupState.foundAccount ? (
                    <p className="text-xs font-medium text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Account found: {lookupState.fullName}
                    </p>
                  ) : (
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-300">
                      No account yet - enter their name
                    </p>
                  )
                )}
                {!lookupState.foundAccount && (
                  <Input
                    label="Reporter Full Name *"
                    value={behalfFullName}
                    onChange={(e) => {
                      setBehalfFullName(e.target.value)
                      if (fieldErrors.behalfFullName) setFieldErrors((p) => ({ ...p, behalfFullName: '' }))
                    }}
                    placeholder="e.g. Rahul Verma"
                    disabled={submitting}
                    error={fieldErrors.behalfFullName}
                  />
                )}
                {(behalfStudentId.trim().length >= 4 && (lookupState.foundAccount ? lookupState.fullName : behalfFullName.trim())) && (
                  <p className="rounded-lg bg-white/80 dark:bg-slate-900/70 border border-primary-200 dark:border-primary-800 px-3 py-2 text-xs text-[#132A2E] dark:text-[#F3EFEA]">
                    This item will be shown as reported by{' '}
                    <strong>{lookupState.foundAccount ? lookupState.fullName : behalfFullName.trim()}</strong>{' '}
                    (ID {maskStudentId(behalfStudentId.trim())}). You are logged as the staff member.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
        <Input
          label="Item Title *"
          value={form.title}
          onChange={updateField('title')}
          placeholder="e.g. Black Sony WH-1000XM5 Headphones"
          disabled={submitting}
          error={fieldErrors.title}
        />

        <div className="space-y-2">
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
            Category *
          </label>
          <div
            role="radiogroup"
            aria-label="Item category"
            className="grid grid-cols-2 sm:grid-cols-5 gap-2"
          >
            {ITEM_CATEGORIES.map((cat) => {
              const selected = form.category === cat
              return (
                <button
                  key={cat}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={submitting}
                  onClick={() => {
                    setForm((prev) => ({ ...prev, category: cat }))
                    if (fieldErrors.category) {
                      setFieldErrors((prev) => ({ ...prev, category: '' }))
                    }
                  }}
                  className={`flex flex-col items-center justify-center gap-1.5 rounded-xl border p-2.5 text-xs font-semibold transition-all focus:outline-none focus:ring-2 focus:ring-primary-500 ${
                    selected
                      ? 'border-primary-600 bg-primary-50 text-primary-800 dark:border-primary-400 dark:bg-primary-950/60 dark:text-primary-200 shadow-sm'
                      : fieldErrors.category
                        ? 'border-red-500 dark:border-red-500'
                        : 'border-[#e2dacb] dark:border-[#273c47] bg-white/80 dark:bg-[#142229]/80 text-[#4b5d61] dark:text-[#a6b7bf] hover:border-primary-400'
                  }`}
                >
                  <CategoryIcon category={cat} size={34} />
                  <span>{cat}</span>
                </button>
              )
            })}
          </div>
          {fieldErrors.category && (
            <p className="text-sm text-red-600">{fieldErrors.category}</p>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">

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
            error={fieldErrors.colour}
          />

          <Input
            label="Brand"
            value={form.brand}
            onChange={updateField('brand')}
            placeholder="e.g. Apple, Hydro Flask, Sony"
            disabled={submitting}
            error={fieldErrors.brand}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Campus Location"
            value={form.location}
            onChange={updateField('location')}
            placeholder="e.g. Main Library 2nd Floor"
            disabled={submitting}
            error={fieldErrors.location}
          />
          {!(isStaff && reportOnBehalf) && (
            <Input
              label="Student / Staff ID *"
              value={form.reporter_student_id}
              onChange={updateField('reporter_student_id')}
              placeholder="e.g. 12204567 or STF-204"
              disabled={submitting}
              required
              error={fieldErrors.reporter_student_id}
            />
          )}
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
            className={`block w-full rounded-lg border px-3 py-2 text-sm text-slate-900 dark:text-slate-100 shadow-sm placeholder-slate-400 dark:placeholder-slate-500 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-slate-100 dark:disabled:bg-slate-800 transition-colors ${
              fieldErrors.description
                ? 'border-red-500 dark:border-red-500'
                : 'border-slate-300 dark:border-slate-700'
            }`}
          />
          {fieldErrors.description && (
            <p className="text-sm text-red-600">{fieldErrors.description}</p>
          )}
        </div>

        {normalizedMode === ITEM_TYPES.FOUND && (
          <div className="space-y-1.5">
            <Input
              label="Private Verification Details (visible only to staff)"
              value={form[ITEM_COLUMNS.PRIVATE_DETAILS]}
              onChange={updateField(ITEM_COLUMNS.PRIVATE_DETAILS)}
              placeholder="e.g. Lock screen photo, engraving, contents inside"
              disabled={submitting}
            />
            <p className="text-xs text-[#516266] dark:text-[#9BA4AC]">
              Don&apos;t put the private detail in the photo or description. Add something only the real owner would know.
            </p>
          </div>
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
              <span>Upload photo (JPEG, PNG, WebP · max 5 MB · EXIF stripped)</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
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

        <label className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={confirmedGenuine}
            onChange={(e) => {
              setConfirmedGenuine(e.target.checked)
              if (fieldErrors.confirmedGenuine) {
                setFieldErrors((prev) => ({ ...prev, confirmedGenuine: '' }))
              }
            }}
            required
            disabled={submitting}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
          />
          <span>I confirm this is genuine</span>
        </label>
        {fieldErrors.confirmedGenuine && (
          <p className="text-sm text-red-600">{fieldErrors.confirmedGenuine}</p>
        )}

        {submitError && (
          <div className="rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 p-3 text-sm text-red-700 dark:text-red-300">
            {submitError}
          </div>
        )}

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
    </PhoneRequiredGate>
    </div>
  )
}

export default ReportItemForm
