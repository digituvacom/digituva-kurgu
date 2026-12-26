// UXP supplies these modules at run time; the rest comes from lib.dom.
declare module "premierepro" {
  const ppro: import("@adobe/premierepro").premierepro;
  export = ppro;
}
declare module "uxp";
declare module "os";
declare module "fs";
