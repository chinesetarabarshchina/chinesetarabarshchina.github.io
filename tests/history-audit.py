"""Read-only history inspection; never print credentials or chapter contents."""
import base64, json, re, subprocess, collections
def git(*args):
    return subprocess.check_output(['git',*args])
objects=git('rev-list','--objects','--all').decode('utf-8','replace').splitlines()
paths={}
for line in objects:
    sha,sep,path=line.partition(' ')
    if sep: paths[sha]=path
meta=git('cat-file','--batch-check=%(objectname) %(objecttype) %(objectsize)','--batch-all-objects').decode().splitlines()
candidates=[]; books=[]; credentials=[]; skipped=0; reviewed=0
for line in meta:
    sha,kind,size=line.split(); size=int(size)
    if kind!='blob' or sha not in paths: continue
    path=paths[sha]
    if re.search(r'\.(?:epub|fb2|mobi|docx|rtf|azw3)$|(?:^|/)(?:chapters?|novels?|books?)/',path,re.I):
        books.append((sha[:12],path))
    if not re.search(r'\.(?:html?|js|mjs|cjs|json|sql|txt|env|ya?ml|md)$|(?:^|/)\.env(?:\.|$)',path,re.I) or re.search(r'(^|/)(vendor|node_modules)/|\.min\.js$',path): continue
    if size>5_000_000: skipped+=1; continue
    candidates.append((sha,path))
proc=subprocess.Popen(['git','cat-file','--batch'],stdin=subprocess.PIPE,stdout=subprocess.PIPE)
for sha,path in candidates:
    proc.stdin.write((sha+'\n').encode());proc.stdin.flush()
    head=proc.stdout.readline().split();size=int(head[2])
    raw=proc.stdout.read(size);proc.stdout.read(1);reviewed+=1
    # Long literal chapter bodies or embedded exports; heuristic, not proof.
    if re.search(rb'''(?i)["']?(?:text|chapter_text)["']?\s*:\s*["'][^"'\r\n]{800,}''',raw) or re.search(rb'(?i)INSERT\s+INTO\s+(?:public\.)?chapters\s*[\s\S]{0,1000}VALUES\s*\(',raw):
        books.append((sha[:12],path))
    privileged=False
    for m in re.finditer(rb'eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}',raw):
        try:
            p=m.group(1); payload=json.loads(base64.urlsafe_b64decode(p+b'='*((-len(p))%4)))
            if payload.get('role')=='service_role': privileged=True
        except (ValueError,TypeError): pass
    if privileged or re.search(rb'(?i)sb_secret_[a-z0-9_-]{20,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|gh[pousr]_[A-Za-z0-9]{30,}',raw):
        credentials.append((sha[:12],path))
proc.stdin.close();proc.wait()
print('Reachable commits:',git('rev-list','--count','--all').decode().strip())
print('Reviewed text blobs:',reviewed,'Skipped oversized text blobs:',skipped)
print('Potential chapter/archive blobs:',len(books),'Potential privileged credential blobs:',len(credentials))
for label,values in [('CHAPTER_CANDIDATE',books),('CREDENTIAL_CANDIDATE',credentials)]:
    for sha,path in values[:30]: print(label,sha,path)
print('Heuristic only: no content or token values printed.')
