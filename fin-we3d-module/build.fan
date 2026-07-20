#! /usr/bin/env fan
//
// finWe3dModule — host-level FIN sysmod that publishes the We3D event
// frontend as an app in the FIN app menu (System Integrator section).
//
// Registration mirrors finChartBuilder: `fin.sysmod` index + a sysMod
// rec in var/host/folio.trio (id:@finWe3dModule).
//

using build

class Build : BuildPod
{
  new make()
  {
    podName = "finWe3dModule"
    summary = "We3D event frontend as a FIN app (System Integrator menu)"
    version = Version("0.1.0")

    meta = [
      "org.name":     "ai4Building",
      "proj.name":    "We3D FIN Module",
      "license.name": "Commercial",
    ]

    depends = [
      "sys     1.0",
      "web     1.0",
      "hx      3.1",
      "skyarc  3.1",
      "skyarcd 3.1",
    ]

    srcDirs = [`fan/`]
    resDirs = [`lib/`, `locale/`, `res/`]

    index = [
      "fin.sysmod": "finWe3dModule::We3dAppMod",
    ]
  }
}
