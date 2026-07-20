using web
using skyarc
using skyarcd

**
** Live-page web API for the We3D module, routed at /finWe3dModule/:
**
**   GET /finWe3dModule/pages/{file}    serve var/we3d/pages/{file} (any logged-in user)
**   PUT /finWe3dModule/upload/{file}   write raw request body to var/we3d/pages/{file} (admin)
**   GET /finWe3dModule/upload          JSON list of page files (admin)
**   GET /finWe3dModule/westack-token   westack bearer token from var/we3d/westack.props
**                                      (any logged-in user; 404 when not configured)
**
** Pages are read from disk per request, so uploads take effect
** immediately - no pod rebuild or FIN restart.
**
const class We3dModWeb : SysWeb
{
  new make(We3dAppMod mod) : super(mod) {}

  File pagesDir() { sys.varDir + `we3d/pages/` }

  override Void onService()
  {
    path := req.modRel.path
    cmd := path.getSafe(0)
    if (cmd == "pages"  && req.method == "GET") { onPage(path[1..-1]);   return }
    if (cmd == "upload" && req.method == "PUT") { onUpload(path[1..-1]); return }
    if (cmd == "upload" && req.method == "GET") { onList; return }
    if (cmd == "westack-token" && req.method == "GET") { onWestackToken; return }
    res.sendErr(404)
  }

  ** Hand the configured westack bearer token to the wrapper page so the
  ** embedded westack UI skips its own login (see res/westack.html). The
  ** token lives in var/we3d/westack.props (`token=wat_...`), never in the pod.
  private Void onWestackToken()
  {
    if (auth(false) == null) return
    file := sys.varDir + `we3d/westack.props`
    token := file.exists ? file.readProps["token"]?.trim : null
    if (token == null || token.isEmpty) { res.sendErr(404); return }
    res.headers["Content-Type"] = "text/plain"
    res.headers["Cache-Control"] = "no-store"
    res.out.print(token).close
  }

  private Void onPage(Str[] rel)
  {
    if (auth(false) == null) return
    file := resolve(rel)
    if (file == null || !file.exists) { res.sendErr(404); return }
    res.headers["Cache-Control"] = "no-cache"
    FileWeblet(file).onService
  }

  private Void onUpload(Str[] rel)
  {
    if (auth(true) == null) return
    file := resolve(rel)
    if (file == null) { res.sendErr(400); return }
    file.parent.create
    out := file.out
    try req.in.pipe(out); finally out.close
    res.headers["Content-Type"] = "text/plain"
    res.out.print("OK " + file.name).close
  }

  private Void onList()
  {
    if (auth(true) == null) return
    names := pagesDir.exists ? pagesDir.listFiles.map |f->Str| { f.name } : Str[,]
    res.headers["Content-Type"] = "application/json"
    res.out.print("[" + names.map |Str n->Str| { n.toCode }.join(",") + "]").close
  }

  ** Authenticated user for this request, or null after sending the
  ** error/login redirect (authenticate handles the unauthenticated case)
  private User? auth(Bool admin)
  {
    session := sys.user.authenticate(req, res)
    if (session == null) return null
    user := session.user
    if (admin && !user.isAdmin) { res.sendErr(403); return null }
    return user
  }

  ** Map path segments to a file under pagesDir; null if empty or unsafe.
  ** Segments are restricted to [A-Za-z0-9._-] and may not be exactly ".."
  ** so the path can never escape pagesDir.
  private File? resolve(Str[] rel)
  {
    if (rel.isEmpty) return null
    ok := rel.all |s| { !s.isEmpty && s != ".." && s.all |c| { c.isAlphaNum || c == '.' || c == '-' || c == '_' } }
    if (!ok) return null
    return pagesDir + Uri.fromStr(rel.join("/"))
  }
}
