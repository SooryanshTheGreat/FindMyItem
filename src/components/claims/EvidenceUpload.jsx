import { useState, useRef } from 'react'
import { Upload, X, FileText } from 'lucide-react'
import { toast } from 'sonner'
import { clsx } from 'clsx'

const MAX_SIZE_MB = 5
const MAX_SIZE_BYTES = MAX_SIZE_MB * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']

export function EvidenceUpload({ onFileSelect, onClear, initialFile = null }) {
  const [file, setFile] = useState(initialFile)
  const [preview, setPreview] = useState(null)
  const [isDragging, setIsDragging] = useState(false)
  const fileInputRef = useRef(null)

  const handleFile = (selectedFile) => {
    if (!selectedFile) return

    if (!ALLOWED_TYPES.includes(selectedFile.type)) {
      toast.error('Unsupported file type. Please upload JPG, PNG, WEBP, or PDF.')
      return
    }

    if (selectedFile.size > MAX_SIZE_BYTES) {
      toast.error(`File is too large. Maximum size is ${MAX_SIZE_MB} MB.`)
      return
    }

    setFile(selectedFile)
    onFileSelect(selectedFile)

    if (selectedFile.type.startsWith('image/')) {
      const reader = new FileReader()
      reader.onloadend = () => setPreview(reader.result)
      reader.readAsDataURL(selectedFile)
    } else {
      setPreview(null)
    }
  }

  const onSelect = (e) => {
    const selected = e.target.files?.[0]
    handleFile(selected)
  }

  const onDrop = (e) => {
    e.preventDefault()
    setIsDragging(false)
    const selected = e.dataTransfer.files?.[0]
    handleFile(selected)
  }

  const clear = () => {
    setFile(null)
    setPreview(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
    onClear()
  }

  const formatSize = (bytes) => {
    if (bytes === 0) return '0 Bytes'
    const k = 1024
    const sizes = ['Bytes', 'KB', 'MB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i]
  }

  return (
    <div className="space-y-3">
      <label className="block text-sm font-medium text-slate-700 dark:text-slate-300">
        Documentary Evidence (Optional)
      </label>

      {file ? (
        <div className="relative flex items-center gap-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900/50 p-3 shadow-sm">
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
            {preview ? (
              <img src={preview} alt="Preview" className="h-full w-full object-cover" />
            ) : (
              <FileText className="h-8 w-8 text-slate-400" />
            )}
          </div>
          
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
              {file.name}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatSize(file.size)} • {file.type.split('/')[1].toUpperCase()}
            </p>
          </div>

          <button
            type="button"
            onClick={clear}
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200 transition-colors"
            title="Remove file"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      ) : (
        <div
          onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          onClick={() => fileInputRef.current?.click()}
          className={clsx(
            "relative cursor-pointer rounded-xl border-2 border-dashed p-6 transition-all",
            isDragging 
              ? "border-primary-500 bg-primary-50/50 dark:bg-primary-950/20" 
              : "border-slate-300 dark:border-slate-700 hover:border-primary-400 hover:bg-slate-50 dark:hover:bg-slate-800/30"
          )}
        >
          <input
            type="file"
            ref={fileInputRef}
            onChange={onSelect}
            accept={ALLOWED_TYPES.join(',')}
            className="hidden"
          />
          
          <div className="flex flex-col items-center justify-center text-center space-y-2">
            <div className="rounded-full bg-primary-100 dark:bg-primary-950/40 p-3">
              <Upload className="h-6 w-6 text-primary-600 dark:text-primary-400" />
            </div>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Click to upload or drag and drop
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                JPG, PNG, WEBP or PDF (max {MAX_SIZE_MB}MB)
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
