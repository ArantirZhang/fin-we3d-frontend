using skyarcd

**
** Host-level module for the We3D app: menu entry (lib/app.trio) plus a
** live-page store under var/we3d/pages served by We3dModWeb, so pages
** can be updated at runtime via the upload API without a FIN restart.
**
const class We3dAppMod : SysMod
{
  // finStackHost::Main.findMods reads this field from every fin.sysmod
  // class at boot (UnknownSlotErr without it)
  const static Str api := "finWe3dModule"

  new make() : super() {}

  override We3dModWeb web() { We3dModWeb(this) }

  ** Seed var/we3d/pages with any pod res/*.html not already on disk
  override Void onStart()
  {
    dir := sys.varDir + `we3d/pages/`
    dir.create
    typeof.pod.files.each |f|
    {
      if (f.pathStr.startsWith("/res/") && f.ext == "html")
      {
        target := dir + Uri.fromStr(f.name)
        if (!target.exists) f.copyTo(target)
      }
    }
  }
}
