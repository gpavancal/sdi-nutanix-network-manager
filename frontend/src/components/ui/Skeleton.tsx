import { clsx } from 'clsx'

function Bone({ className }: { className?: string }) {
  return <div className={clsx('skeleton rounded-xl', className)} />
}

/** Skeleton for a dashboard / thread list row */
export function SkeletonRow() {
  return (
    <div className="flex items-center gap-4 px-6 py-4">
      <Bone className="w-9 h-9 rounded-2xl shrink-0" />
      <div className="flex-1 space-y-2">
        <Bone className="h-3 w-3/5" />
        <Bone className="h-2.5 w-2/5" />
      </div>
      <Bone className="h-2.5 w-16 shrink-0" />
    </div>
  )
}

/** Skeleton for a VM card in the search panel */
export function SkeletonCard() {
  return (
    <div className="rounded-2xl border border-slate-100 p-3 space-y-2.5">
      <div className="flex items-start justify-between gap-2">
        <Bone className="h-3 w-2/3" />
        <Bone className="h-4 w-10 rounded-full" />
      </div>
      <Bone className="h-2.5 w-1/3" />
      <div className="flex gap-1.5">
        <Bone className="h-4 w-12 rounded-lg" />
        <Bone className="h-4 w-12 rounded-lg" />
        <Bone className="h-4 w-12 rounded-lg" />
      </div>
    </div>
  )
}

/** Skeleton for a log entry row */
export function SkeletonLog() {
  return (
    <div className="flex gap-3 px-3 py-3">
      <Bone className="w-4 h-4 rounded-full shrink-0 mt-0.5" />
      <div className="flex-1 space-y-1.5">
        <div className="flex gap-1.5">
          <Bone className="h-3.5 w-12 rounded-lg" />
          <Bone className="h-3.5 w-28" />
        </div>
        <Bone className="h-2.5 w-full" />
        <Bone className="h-2.5 w-3/4" />
        <Bone className="h-2 w-20" />
      </div>
    </div>
  )
}

/** Skeleton for endpoint row */
export function SkeletonEndpointRow() {
  return (
    <div className="flex items-center gap-4 px-6 py-3.5">
      <Bone className="w-8 h-8 rounded-xl shrink-0" />
      <div className="flex-1 space-y-2">
        <Bone className="h-3 w-1/2" />
        <Bone className="h-2.5 w-3/4" />
      </div>
      <div className="flex gap-1.5 shrink-0">
        <Bone className="h-5 w-14 rounded-full" />
        <Bone className="h-5 w-14 rounded-full" />
      </div>
    </div>
  )
}
