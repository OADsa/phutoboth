import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1'

const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cleanup-secret' }
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
const roomIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const oneHour = 60 * 60 * 1000

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const expected = Deno.env.get('STRIP_CLEANUP_SECRET')
  if (!expected || req.headers.get('x-cleanup-secret') !== expected) return json({ error: 'unauthorized' }, 401)
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
  const bucket = 'strip-photos'
  try {
    const body = await req.json().catch(() => ({}))
    const dryRun = body.dry_run === true || new URL(req.url).searchParams.get('dry_run') === '1'
    const report = { dry_run: dryRun, inspected_folders: 0, skipped: [] as Array<{ folder: string, reason: string }>, orphan_folders: [] as string[], files: [] as string[], deleted_rooms: [] as string[] }
    for (const folder of await listRootFolders(admin, bucket)) {
      report.inspected_folders++
      if (!roomIdPattern.test(folder)) { report.skipped.push({folder,reason:'invalid_room_id'}); continue }
      const listing = await listPrefix(admin, bucket, folder)
      if (!listing.paths.length) { report.skipped.push({folder,reason:'empty_folder'}); continue }
      if (listing.missingTimestamp) { report.skipped.push({folder,reason:'missing_file_timestamp'}); continue }
      if (Date.now() - listing.newestMs < oneHour) { report.skipped.push({folder,reason:'recent_file'}); continue }
      const { data: room, error: roomError } = await admin.from('rooms').select('id').eq('id', folder).maybeSingle()
      if (roomError) throw roomError
      if (room) { report.skipped.push({folder,reason:'room_exists'}); continue }
      report.orphan_folders.push(folder)
      report.files.push(...listing.paths)
      if (!dryRun) await removeFiles(admin, bucket, listing.paths)
    }
    if (!dryRun) {
      const { data: deleted, error } = await admin.rpc('cleanup_expired_rooms')
      if (error) throw error
      report.deleted_rooms = deleted || []
    }
    return json(report)
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : 'cleanup failed' }, 500)
  }
})

async function listRootFolders(admin: ReturnType<typeof createClient>, bucket: string) {
  const folders: string[] = []
  let offset = 0
  while (true) {
    const { data, error } = await admin.storage.from(bucket).list('', { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw error
    for (const item of data || []) if (!item.id) folders.push(item.name)
    if (!data || data.length < 1000) break
    offset += data.length
  }
  return folders
}

async function listPrefix(admin: ReturnType<typeof createClient>, bucket: string, roomId: string) {
  const paths: string[] = []
  let newestMs = 0
  let missingTimestamp = false
  let offset = 0
  while (true) {
    const { data, error } = await admin.storage.from(bucket).list(roomId, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } })
    if (error) throw error
    for (const file of data || []) {
      if (!file.id) continue
      const timestamp = file.updated_at || file.created_at
      const timestampMs = timestamp ? Date.parse(timestamp) : NaN
      if (!Number.isFinite(timestampMs)) missingTimestamp = true
      else newestMs = Math.max(newestMs, timestampMs)
      paths.push(`${roomId}/${file.name}`)
    }
    if (!data || data.length < 1000) break
    offset += data.length
  }
  return {paths,newestMs,missingTimestamp}
}

async function removeFiles(admin: ReturnType<typeof createClient>, bucket: string, paths: string[]) {
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await admin.storage.from(bucket).remove(paths.slice(i, i + 100))
    if (error) throw error
  }
}
