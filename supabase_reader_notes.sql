-- Account-private online notes. No excerpts or chapter contents stored.
CREATE TABLE IF NOT EXISTS public.reader_notes (id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,chapter_id text NOT NULL REFERENCES public.chapters(id) ON DELETE CASCADE,paragraph integer NOT NULL CHECK(paragraph BETWEEN 0 AND 1000000),start_offset integer NOT NULL CHECK(start_offset BETWEEN 0 AND 1000000),end_offset integer NOT NULL CHECK(end_offset>start_offset AND end_offset<=1000000),text_hash text NOT NULL CHECK(text_hash ~ '^[0-9a-f]{8}$'),color text NOT NULL CHECK(color IN ('gold','rose','mint','blue')),note text NOT NULL DEFAULT '' CHECK(char_length(note)<=1000),created_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.reader_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reader_notes FROM PUBLIC,anon,authenticated;
GRANT SELECT,DELETE ON public.reader_notes TO authenticated;
GRANT INSERT(id,chapter_id,paragraph,start_offset,end_offset,text_hash,color,note),UPDATE(color,note) ON public.reader_notes TO authenticated;
CREATE INDEX IF NOT EXISTS reader_notes_owner_chapter_idx ON public.reader_notes(user_id,chapter_id,created_at);
CREATE INDEX IF NOT EXISTS reader_notes_chapter_idx ON public.reader_notes(chapter_id);
DROP POLICY IF EXISTS reader_notes_select ON public.reader_notes;
DROP POLICY IF EXISTS reader_notes_insert ON public.reader_notes;
DROP POLICY IF EXISTS reader_notes_update ON public.reader_notes;
DROP POLICY IF EXISTS reader_notes_delete ON public.reader_notes;
CREATE POLICY reader_notes_select ON public.reader_notes FOR SELECT TO authenticated USING(user_id=(select auth.uid()));
CREATE POLICY reader_notes_insert ON public.reader_notes FOR INSERT TO authenticated WITH CHECK(user_id=(select auth.uid()) AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=(select auth.uid())::text AND NOT coalesce(u.banned,false)));
CREATE POLICY reader_notes_update ON public.reader_notes FOR UPDATE TO authenticated USING(user_id=(select auth.uid())) WITH CHECK(user_id=(select auth.uid()) AND EXISTS(SELECT 1 FROM public.users u WHERE u.id=(select auth.uid())::text AND NOT coalesce(u.banned,false)));
CREATE POLICY reader_notes_delete ON public.reader_notes FOR DELETE TO authenticated USING(user_id=(select auth.uid()));
