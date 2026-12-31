// @version 2.2 - Phase 1 redesign: Windows 11 light theme
/* eslint-disable no-unused-vars, react-hooks/exhaustive-deps */
import React, { useState, useRef, useEffect, createContext, useContext } from "react";
// @ts-ignore
import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.REACT_APP_SUPABASE_URL || "https://zzquivyrvttdjusafvgn.supabase.co";
const SUPABASE_KEY = process.env.REACT_APP_SUPABASE_KEY || "sb_publishable_wRUWzTFYMBVskBHmNP3MBw_-3po6dXb";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// Sign-in goes through Supabase Auth. The user row is read without the password column.
const USER_COLS = "id,name,email,role,avatar,permissions,restaurant_id,auth_id";
async function loadProfile() {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) return null;
  const { data, error } = await supabase.from("app_users").select(USER_COLS).eq("auth_id", session.user.id).maybeSingle();
  if (error) throw error;
  return data || null;
}
// Billing columns on restaurants (SQL 11). Only the Stripe webhook writes them.
const BILL_COLS = "plan,trial_ends_at,subscription_status,current_period_end,billing_interval,stripe_subscription_id";
const toBilling = (d) => ("trial_ends_at" in d) ? {
  trialEndsAt: d.trial_ends_at || null, status: d.subscription_status || null,
  periodEnd: d.current_period_end || null, interval: d.billing_interval || null, hasSub: !!d.stripe_subscription_id,
} : null;
// ─── READ-ONLY MODE (free trial or subscription ended) ──────────────────────────
// The restaurant can still SEE everything, but nothing is saved: every insert / update /
// upsert / delete is refused right here, before it leaves the browser, whatever screen
// asked for it. Data is never deleted. Settings (language, currency) stay editable.
const isReadOnly = (plan, b) => {
  if (!b) return false;                      // billing columns not there yet: never lock
  const live = !!b.hasSub && ["active","trialing","past_due"].includes(b.status);
  if (live) return false;
  if (b.hasSub) return true;                 // had a subscription and it ended
  const trialEnd = b.trialEndsAt ? new Date(b.trialEndsAt).getTime() : null;
  return plan === "trial" && trialEnd !== null && trialEnd <= Date.now();
};
let READ_ONLY = false;
let VIEW_ONLY = false;                       // the user's permission on the current screen is "view"
let onReadOnlyBlocked = null;
const RO_OPEN_TABLES = ["app_settings"];
const roText = (lang) => lang === "en"
  ? "Your account is read-only. Pick a plan in Settings > Billing to edit again."
  : "Tu cuenta está en solo lectura. Elige un plan en Configuración > Suscripción para volver a editar.";
const permText = (lang) => lang === "en"
  ? "You can only view this section. Ask your administrator for edit permission."
  : "En esta sección solo puedes ver. Pide permiso de edición a tu administrador.";
const blockText = (lang) => READ_ONLY ? roText(lang) : permText(lang);
function blockedQuery() {
  const res = { data: null, error: { message: blockText(READ_ONLY_LANG), code: "read_only" }, status: 403, count: null };
  const chain = new Proxy(function () {}, {
    get(_, k) { return k === "then" ? (ok, bad) => Promise.resolve(res).then(ok, bad) : () => chain; },
    apply() { return chain; },
  });
  return chain;
}
let READ_ONLY_LANG = "es";
const _rawFrom = supabase.from.bind(supabase);
supabase.from = (table) => {
  const q = _rawFrom(table);
  if ((!READ_ONLY && !VIEW_ONLY) || RO_OPEN_TABLES.includes(table)) return q;
  return new Proxy(q, {
    get(t, k) {
      if (k === "insert" || k === "update" || k === "upsert" || k === "delete") {
        return () => { if (onReadOnlyBlocked) onReadOnlyBlocked(); return blockedQuery(); };
      }
      const v = t[k];
      return typeof v === "function" ? v.bind(t) : v;
    },
  });
};
// Shows one notice (at most every 3 s) when something tried to save in read-only mode.
function ReadOnlyNotice() {
  const showToast = useToast();
  const { lang } = useApp();
  useEffect(() => {
    let last = 0;
    onReadOnlyBlocked = () => { const n = Date.now(); if (n - last > 3000) { last = n; showToast(blockText(lang), "info"); } };
    return () => { onReadOnlyBlocked = null; };
  }, [lang]);
  return null;
}

// Plan Básico ("starter") limits. Every other plan has none: "pro", the free trial (a Premium
// trial) and "owner" (the owner's own restaurant, set by hand in the database).
const hasPremium = (plan) => plan !== "starter";
const BASIC_SCAN_LIMIT = 20;
const BASIC_USER_LIMIT = 3;
async function countScansThisMonth(rid) {
  const start = new Date(); start.setDate(1); start.setHours(0, 0, 0, 0);
  const { count, error } = await supabase.from("ai_scans").select("id", { count: "exact", head: true })
    .eq("restaurant_id", rid).gte("created_at", start.toISOString());
  return error ? null : (count || 0);   // null: the counter table is not there yet, so no limit
}
// Shown in place of a Premium screen on the Básico plan.
function PremiumLock({ title, text, points }) {
  const { lang, currentUser, setPage, setSettingsTab } = useApp();
  const en = lang === "en";
  return (
    <div style={{ padding:20, display:"flex", justifyContent:"center" }}>
      <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"28px 24px", maxWidth:520, width:"100%", display:"flex", flexDirection:"column", gap:14 }}>
        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
          <i className="ti ti-lock" aria-hidden="true" style={{ fontSize:22, color:ACCENT }}/>
          <span style={{ fontSize:12, fontWeight:600, color:ACCENT, textTransform:"uppercase", letterSpacing:0.4 }}>Premium</span>
        </div>
        <div style={{ fontSize:20, fontWeight:600, color:TEXT }}>{title}</div>
        <div style={{ fontSize:14, color:TEXT2, lineHeight:1.5 }}>{text}</div>
        {points && points.length > 0 && (
          <ul style={{ margin:0, paddingLeft:0, listStyle:"none", display:"flex", flexDirection:"column", gap:8 }}>
            {points.map((pt, i) => (
              <li key={i} style={{ display:"flex", gap:8, fontSize:14, color:TEXT }}>
                <i className="ti ti-check" aria-hidden="true" style={{ color:FC_OK, fontSize:16, flexShrink:0, marginTop:1 }}/>{pt}
              </li>
            ))}
          </ul>
        )}
        {currentUser?.role === "admin"
          ? <button style={{ ...g.btnP, alignSelf:"flex-start" }} onClick={() => { setSettingsTab("billing"); setPage("settings"); }}>
              <i className="ti ti-crown" aria-hidden="true"/>{en ? "See plans" : "Ver planes"}
            </button>
          : <div style={{ fontSize:13, color:TEXT2 }}>{en ? "Ask your restaurant's administrator to upgrade to Premium." : "Pide al administrador de tu restaurante que pase al plan Premium."}</div>}
      </div>
    </div>
  );
}

const isBadLogin = (e) => !!e && (e.code === "invalid_credentials" || /invalid login credentials/i.test(e.message || ""));

const LOGO_URL = "https://i.ibb.co/848yS9KQ/CC-removebg-preview.png";
const ICON_URL = "https://i.ibb.co/4RDLtvDb/Small-CC.png";
const ACCENT  = "#C8312B";
const ACCENT2 = "#A8261F";
const BG      = "#F2F2F7";
const SURF    = "#FFFFFF";
const SURF2   = "#F2F2F7";
const BDR     = "#E5E5EA";
const TEXT    = "#1C1C1E";
const TEXT2   = "#6C6C70";
const WARN_BG = "#FFF4CE";
const WARN_BDR= "#F1E2A9";
const WARN_ICO= "#9D5D00";
const FC_OK   = "#0F7B0F";
const FC_WARN = "#9D5D00";
const FC_ERR  = "#C42B1C";
const MOBILE_BP = 768;

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(window.innerWidth < MOBILE_BP);
  useEffect(() => {
    const handler = () => setIsMobile(window.innerWidth < MOBILE_BP);
    window.addEventListener("resize", handler);
    return () => window.removeEventListener("resize", handler);
  }, []);
  return isMobile;
}
const UNITS_ES = ["lb","oz","kg","g","L","ml","fl oz","gal","qt","taza","tbsp","tsp","ct","docena","caja","bolsa","manojo","lata","botella","bloque","case"];
const UNITS_EN = ["lb","oz","kg","g","L","ml","fl oz","gal","qt","cup","tbsp","tsp","ct","dozen","box","bag","bunch","can","bottle","block","case"];
const UNITS = UNITS_ES;
function getUnits(lang){ return lang==="en"?UNITS_EN:UNITS_ES; }
function translateUnit(unit, toLang){
  if(!unit) return unit;
  if(toLang==="en"){const i=UNITS_ES.indexOf(unit);return i>=0?UNITS_EN[i]:unit;}
  else{const i=UNITS_EN.indexOf(unit);return i>=0?UNITS_ES[i]:unit;}
}
const ROLE_COLORS = { admin: ACCENT, chef: "#9D5D00", employee: "#0062CC" };

// ─── UI TRANSLATIONS ─────────────────────────────────────────────────────────
const UI = {
  // Generic actions
  edit:{es:"Editar",en:"Edit"}, delete:{es:"Eliminar",en:"Delete"}, add:{es:"Agregar",en:"Add"},
  save:{es:"Guardar",en:"Save"}, cancel:{es:"Cancelar",en:"Cancel"}, close:{es:"Cerrar",en:"Close"},
  search:{es:"Buscar...",en:"Search..."}, actions:{es:"Acciones",en:"Actions"}, all:{es:"Todas las categorías",en:"All categories"},
  yes:{es:"Sí",en:"Yes"}, no:{es:"No",en:"No"}, confirm:{es:"Confirmar",en:"Confirm"},
  // Dashboard
  ingredientsRegistered:{es:"registrados",en:"registered"}, activeRecipes:{es:"Recetas activas",en:"Active recipes"},
  inMenu:{es:"en menú",en:"in menu"}, avgCost:{es:"Costo promedio",en:"Average cost"}, perPortion:{es:"por porción",en:"per portion"},
  priceAlerts:{es:"Alertas precio",en:"Price alerts"}, roseThisWeek:{es:"subieron esta semana",en:"rose this week"},
  priceVariation:{es:"Variación de precios",en:"Price variation"}, ingredient:{es:"Ingrediente",en:"Ingredient"},
  previous:{es:"Anterior",en:"Previous"}, current:{es:"Actual",en:"Current"}, variation:{es:"Var.",en:"Var."},
  recipesByMargin:{es:"Recetas por margen",en:"Recipes by margin"}, dish:{es:"Plato",en:"Dish"},
  costPerPortion:{es:"Costo/porc.",en:"Cost/portion"}, sellPrice:{es:"P.Venta",en:"Sell price"}, margin:{es:"Margen",en:"Margin"},
  totalIngredients:{es:"Ingredientes",en:"Ingredients"},
  // Ingredients
  total:{es:"Total",en:"Total"}, pricesRose:{es:"Subieron precio",en:"Prices rose"}, suppliers:{es:"Proveedores",en:"Suppliers"},
  allSuppliers:{es:"Todos los proveedores",en:"All suppliers"}, name:{es:"Nombre",en:"Name"}, supplier:{es:"Proveedor",en:"Supplier"},
  unitPurchase:{es:"U.Compra",en:"Buy unit"}, unitUse:{es:"U.Uso",en:"Use unit"},
  price:{es:"Precio",en:"Price"}, category:{es:"Categoría",en:"Category"},
  newIngredient:{es:"Nuevo ingrediente",en:"New ingredient"}, editIngredient:{es:"Editar ingrediente",en:"Edit ingredient"},
  currentPrice:{es:"Precio actual",en:"Current price"}, prevPrice:{es:"Precio anterior",en:"Previous price"},
  unitsPerPack:{es:"Contenido del empaque",en:"Package contents"},
  costPerUnit:{es:"Costo por unidad",en:"Cost per unit"},
  // Recipes
  newRecipe:{es:"Nueva receta",en:"New recipe"}, editRecipe:{es:"Editar receta",en:"Edit recipe"},
  bestMargin:{es:"Mejor margen",en:"Best margin"}, worstMargin:{es:"Margen más bajo",en:"Lowest margin"},
  sortAZ:{es:"A-Z",en:"A-Z"}, sortMarginBest:{es:"Mejor margen primero",en:"Best margin first"}, sortCostHigh:{es:"Mayor costo primero",en:"Highest cost first"},
  portions:{es:"Porciones",en:"Portions"}, size:{es:"Tamaño",en:"Size"}, waste:{es:"Merma",en:"Waste"},
  cost:{es:"Costo",en:"Cost"}, costWaste:{es:"C/merma",en:"Cost w/waste"}, allergensCol:{es:"Alérgenos",en:"Allergens"},
  nameEs:{es:"Nombre (Español)",en:"Name (Spanish)"}, nameEn:{es:"Nombre (English)",en:"Name (English)"}, optional:{es:"opcional",en:"optional"},
  portionSize:{es:"Tamaño/porción",en:"Portion size"}, wastePct:{es:"% Merma",en:"% Waste"}, batch:{es:"Batch",en:"Batch"},
  newCat:{es:"Nueva",en:"New"}, catName:{es:"Nombre categoría",en:"Category name"},
  prepTime:{es:"Tiempo de prep",en:"Prep time"}, cookTime:{es:"Tiempo de cocción",en:"Cook time"}, shelfLife:{es:"Vida útil",en:"Shelf life"},
  tabIngredients:{es:"Ingredientes",en:"Ingredients"}, tabSteps:{es:"Paso a paso",en:"Steps"}, tabAllergens:{es:"Alérgenos",en:"Allergens"},
  addIngredient:{es:"Agregar",en:"Add"}, selectIngredient:{es:"— Seleccionar —",en:"— Select —"}, quantity:{es:"Cantidad",en:"Quantity"}, unit:{es:"Unidad",en:"Unit"},
  costSummary:{es:"Resumen de costos",en:"Cost summary"}, ingredientsCost:{es:"Costo ingredientes",en:"Ingredients cost"},
  total2:{es:"Total",en:"Total"}, byPortion:{es:"Por porción",en:"Per portion"},
  priceToMargin:{es:"Precio → Margen",en:"Price → Margin"}, marginToPrice:{es:"Margen → Precio",en:"Margin → Price"},
  sellingPrice:{es:"Precio de venta ($)",en:"Selling price ($)"}, targetMargin:{es:"Margen deseado (%)",en:"Target margin (%)"}, suggestedPrice:{es:"Precio sugerido",en:"Suggested price"},
  addStep:{es:"Agregar paso",en:"Add step"}, noStepsYet:{es:"Sin pasos en esta etapa todavía.",en:"No steps in this stage yet."},
  stepEsPlaceholder:{es:"Paso en español...",en:"Step in Spanish..."}, stepEnPlaceholder:{es:"Step in English (optional)...",en:"Paso en inglés (opcional)..."},
  selectAllergens:{es:"Selecciona los alérgenos presentes en esta receta.",en:"Select the allergens present in this recipe."},
  contains:{es:"Contiene",en:"Contains"}, saveRecipe:{es:"Guardar receta",en:"Save recipe"}, downloadPdf:{es:"Descargar PDF",en:"Download PDF"},
  // Invoices
  dropHere:{es:"Arrastra tu factura aquí",en:"Drag your invoice here"}, photoOrPdf:{es:"Foto (JPG, PNG) o PDF",en:"Photo (JPG, PNG) or PDF"},
  analyzeAI:{es:"Analizar con IA",en:"Analyze with AI"}, reviewItems:{es:"Revisar",en:"Review"}, items:{es:"ítems",en:"items"},
  willBeAdded:{es:"Los ingredientes confirmados se agregarán a tu base de datos automáticamente.",en:"Confirmed ingredients will be added to your database automatically."},
  qty:{es:"Cant.",en:"Qty"}, unitPrice:{es:"P.Unit",en:"Unit price"}, action:{es:"Acción",en:"Action"}, grouped:{es:"AGRUPADO",en:"GROUPED"},
  confirmSave:{es:"Confirmar y guardar",en:"Confirm and save"}, savedInvoice:{es:"¡Factura guardada!",en:"Invoice saved!"},
  ingredientsUpdated:{es:"Los ingredientes se actualizaron automáticamente.",en:"Ingredients were updated automatically."},
  uploadAnother:{es:"Subir otra factura",en:"Upload another invoice"}, previousInvoices:{es:"Facturas anteriores",en:"Previous invoices"},
  date:{es:"Fecha",en:"Date"}, totalCol:{es:"Total",en:"Total"},
  // Inventory
  lastCountSaved:{es:"Último conteo guardado.",en:"Last count saved."}, noInventoryYet:{es:"Sin inventario registrado.",en:"No inventory recorded yet."},
  startCount:{es:"Iniciar conteo",en:"Start count"}, countInProgress:{es:"Conteo en curso",en:"Count in progress"},
  totalValue:{es:"Valor total",en:"Total value"}, counted:{es:"Contados",en:"Counted"}, outOfStock:{es:"Agotados",en:"Out of stock"},
  newCount:{es:"Nuevo conteo",en:"New count"}, sealedPacks:{es:"Empaques cerrados",en:"Sealed packs"}, loosePacks:{es:"Sueltas",en:"Loose units"},
  valueCol:{es:"Valor",en:"Value"}, startFirstCount:{es:"Iniciar primer conteo",en:"Start first count"},
  // Shopping
  totalItems:{es:"Total ítems",en:"Total items"}, pending:{es:"Pendientes",en:"Pending"}, alreadyBought:{es:"Ya comprado",en:"Already bought"},
  totalEst:{es:"Total est.",en:"Est. total"}, addItem:{es:"Agregar ítem",en:"Add item"}, regenerate:{es:"Regenerar",en:"Regenerate"},
  clearBought:{es:"Limpiar comprados",en:"Clear bought"}, note:{es:"Nota",en:"Note"}, optionalNote:{es:"opcional",en:"optional"},
  addToList:{es:"Agregar a la lista",en:"Add to list"},
  bought:{es:"comprados",en:"bought"}, subtotal:{es:"Subtotal",en:"Subtotal"}, estTotal:{es:"Total estimado",en:"Estimated total"},
  // Settings
  myAccount:{es:"Mi cuenta",en:"My account"}, users:{es:"Usuarios",en:"Users"}, signOut:{es:"Cerrar sesión",en:"Sign out"},
  newUser:{es:"Nuevo usuario",en:"New user"}, editUser:{es:"Editar usuario",en:"Edit user"}, email:{es:"Correo",en:"Email"},
  newPassword:{es:"Nueva contraseña",en:"New password"}, password:{es:"Contraseña",en:"Password"}, role:{es:"Rol",en:"Role"},
  modulePerms:{es:"Permisos por módulo",en:"Module permissions"}, noAccess:{es:"Sin acceso",en:"No access"},
  viewOnly:{es:"Solo ver",en:"View only"}, viewEdit:{es:"Ver y editar",en:"View & edit"}, adminFullAccess:{es:"Los administradores tienen acceso completo.",en:"Admins have full access."},
};
function t(key, lang) { return (UI[key] && UI[key][lang]) || (UI[key] && UI[key].es) || key; }


const CAT_ING = [
  { id:"carnes",      label:"Carnes & Proteínas", label_en:"Meat & Protein",     color:"#C42B1C" },
  { id:"lacteos",     label:"Lácteos",             label_en:"Dairy",              color:"#0062CC" },
  { id:"vegetales",   label:"Vegetales & Frutas",  label_en:"Vegetables & Fruit", color:ACCENT    },
  { id:"panaderia",   label:"Panadería & Granos",  label_en:"Bakery & Grains",    color:"#9D5D00" },
  { id:"condimentos", label:"Condimentos & Salsas",label_en:"Condiments & Sauces",color:"#C084FC" },
  { id:"aceites",     label:"Aceites & Líquidos",  label_en:"Oils & Liquids",     color:"#38BDF8" },
  { id:"empaque",     label:"Empaque & Desechables",label_en:"Packaging & Disposables",color:"#6E6E73" },
  { id:"otros",       label:"Otros",               label_en:"Other",              color:TEXT2     },
];
// Ingredients in this category (containers, cups, napkins...) count as packaging in a dish's cost:
// they are added per portion like any ingredient, but the dish's waste % does not apply to them.
const PACK_CAT = "empaque";

const DEFAULT_RECIPE_CATS = [];

const INIT_INGREDIENTS = [
  { id:1,  name:"Carne molida",   category:"carnes",      supplier:"Restaurant Depot", unit_purchase:"lb",    unit_use:"oz",    price:4.99,  prev_price:4.50, pack_size:null },
  { id:2,  name:"Pollo",          category:"carnes",      supplier:"Restaurant Depot", unit_purchase:"lb",    unit_use:"oz",    price:2.57,  prev_price:2.40, pack_size:null },
  { id:3,  name:"Queso cheddar",  category:"lacteos",     supplier:"Sysco",            unit_purchase:"lb",    unit_use:"oz",    price:3.50,  prev_price:3.80, pack_size:null },
  { id:4,  name:"Crema ácida",    category:"lacteos",     supplier:"Sysco",            unit_purchase:"lb",    unit_use:"oz",    price:2.10,  prev_price:2.10, pack_size:null },
  { id:5,  name:"Lechuga romana", category:"vegetales",   supplier:"Farmer's Market",  unit_purchase:"bolsa", unit_use:"ct",    price:1.25,  prev_price:1.10, pack_size:3    },
  { id:6,  name:"Aguacate",       category:"vegetales",   supplier:"Farmer's Market",  unit_purchase:"ct",    unit_use:"ct",    price:1.10,  prev_price:0.85, pack_size:null },
  { id:7,  name:"Cilantro",       category:"vegetales",   supplier:"Farmer's Market",  unit_purchase:"manojo",unit_use:"manojo",price:0.75,  prev_price:0.80, pack_size:null },
  { id:8,  name:"Tomate",         category:"vegetales",   supplier:"Farmer's Market",  unit_purchase:"lb",    unit_use:"oz",    price:1.30,  prev_price:1.30, pack_size:null },
  { id:9,  name:"Pan HD Roll",    category:"panaderia",   supplier:"Local Bakery",     unit_purchase:"bolsa", unit_use:"ct",    price:3.99,  prev_price:3.50, pack_size:8    },
  { id:10, name:'Tortilla 8"',    category:"panaderia",   supplier:"Local Bakery",     unit_purchase:"bolsa", unit_use:"ct",    price:5.40,  prev_price:5.40, pack_size:30   },
  { id:11, name:"Chile jalapeño", category:"condimentos", supplier:"Farmer's Market",  unit_purchase:"ct",    unit_use:"ct",    price:0.35,  prev_price:0.30, pack_size:null },
  { id:12, name:"Aceite vegetal", category:"aceites",     supplier:"Restaurant Depot", unit_purchase:"gal",   unit_use:"tbsp",  price:8.99,  prev_price:8.50, pack_size:null },
];

const INIT_RECIPES = [
  { id:1, name:"Tacos de Carne",      category:"tacos",       portions:3, portion_size:4,  portion_unit:"oz", waste_pct:8,  selling_price:12.00,
    ingredients:[{ing_id:1,qty:6,unit:"oz"},{ing_id:9,qty:3,unit:"ct"},{ing_id:3,qty:1.5,unit:"oz"},{ing_id:5,qty:0.5,unit:"ct"},{ing_id:8,qty:1,unit:"oz"}] },
  { id:2, name:"Quesadilla de Pollo", category:"quesadillas", portions:1, portion_size:1,  portion_unit:"ct", waste_pct:5,  selling_price:9.50,
    ingredients:[{ing_id:2,qty:4,unit:"oz"},{ing_id:10,qty:2,unit:"ct"},{ing_id:3,qty:2,unit:"oz"},{ing_id:4,qty:1,unit:"oz"}] },
  { id:3, name:"Burrito Especial",    category:"burritos",    portions:1, portion_size:12, portion_unit:"oz", waste_pct:10, selling_price:13.00,
    ingredients:[{ing_id:1,qty:5,unit:"oz"},{ing_id:10,qty:1,unit:"ct"},{ing_id:3,qty:2,unit:"oz"},{ing_id:6,qty:0.5,unit:"ct"}] },
  { id:4, name:"Guacamole",           category:"sides",       portions:4, portion_size:4,  portion_unit:"oz", waste_pct:15, selling_price:4.00,
    ingredients:[{ing_id:6,qty:2,unit:"ct"},{ing_id:7,qty:0.2,unit:"manojo"},{ing_id:8,qty:2,unit:"oz"},{ing_id:11,qty:1,unit:"ct"}] },
];

const INIT_INVOICES = [
  { id:1, date:"2026-05-28", supplier:"Restaurant Depot", items:6, total:"$142.30" },
  { id:2, date:"2026-06-01", supplier:"Sysco",            items:4, total:"$89.50"  },
];

const AppCtx = createContext(null);
const useApp = () => useContext(AppCtx);

// ─── TOAST SYSTEM ────────────────────────────────────────────────────────────
const ToastCtx = createContext(null);
const useToast = () => useContext(ToastCtx);

function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  function showToast(msg, type="success") {
    const id = Date.now();
    setToasts(p=>[...p, {id, msg, type}]);
    setTimeout(()=>setToasts(p=>p.filter(t=>t.id!==id)), 3000);
  }
  const colors = { success:{bg:SURF,border:FC_OK,icon:"ti-check",color:FC_OK}, error:{bg:SURF,border:FC_ERR,icon:"ti-x",color:FC_ERR}, info:{bg:SURF,border:"#0062CC",icon:"ti-info-circle",color:"#0062CC"} };
  return (
    <ToastCtx.Provider value={showToast}>
      {children}
      <div style={{position:"fixed",bottom:80,left:"50%",transform:"translateX(-50%)",zIndex:9999,display:"flex",flexDirection:"column",gap:8,alignItems:"center",pointerEvents:"none",width:"90%",maxWidth:340}}>
        {toasts.map(t=>{
          const c=colors[t.type]||colors.success;
          return (
            <div key={t.id} style={{background:c.bg,border:`1px solid ${c.border}`,borderRadius:8,padding:"12px 16px",display:"flex",alignItems:"center",gap:10,width:"100%",boxShadow:"0 4px 20px rgba(0,0,0,0.12)",animation:"slideUp 0.3s ease"}}>
              <i className={`ti ${c.icon}`} style={{fontSize:16,color:c.color,flexShrink:0}}/>
              <span style={{fontSize:13,color:TEXT,fontWeight:500}}>{t.msg}</span>
            </div>
          );
        })}
      </div>
      <style>{`@keyframes slideUp { from { opacity:0; transform:translateY(20px); } to { opacity:1; transform:translateY(0); } }`}</style>
    </ToastCtx.Provider>
  );
}

// ─── helpers ───────────────────────────────────────────────────────────────
function priceDiff(cur, prev) {
  if (!prev || prev === cur) return { pct:0, up:false, same:true };
  const pct = ((cur - prev) / prev) * 100;
  return { pct: Math.abs(pct).toFixed(1), up: pct > 0, same: false };
}

// ─── UNIT CONVERSION TABLE ───────────────────────────────────────────────────
// All units converted to a common base (grams for weight, ml for volume)
const UNIT_TO_BASE = {
  // Weight → grams
  "g":      1,
  "kg":     1000,
  "oz":     28.349523125,
  "lb":     453.59237,
  // Volume → ml
  "ml":     1,
  "L":      1000,
  "fl oz":  29.5735295625,
  "qt":     946.352946,
  "gal":    3785.411784,
  "taza":   236.5882365,
  "cup":    236.5882365,
  "tbsp":   14.78676478125,
  "tsp":    4.92892159375,
};
const WEIGHT_UNITS = new Set(["g","kg","oz","lb"]);
const VOLUME_UNITS = new Set(["ml","L","fl oz","qt","gal","taza","cup","tbsp","tsp"]);
// Count units → pieces (ct). Separate from UNIT_TO_BASE, which only holds weight/volume.
const COUNT_TO_CT = { "ct":1, "docena":12, "dozen":12 };

// ─── COUNTRY / CURRENCY / UNIT SYSTEM ────────────────────────────────────────
const COUNTRIES = [
  { code:"US", name:"United States",        currency:"$",  unitSystem:"imperial" },
  { code:"MX", name:"México",               currency:"$",  unitSystem:"metric"   },
  { code:"ES", name:"España",               currency:"€",  unitSystem:"metric"   },
  { code:"AR", name:"Argentina",            currency:"$",  unitSystem:"metric"   },
  { code:"CO", name:"Colombia",             currency:"$",  unitSystem:"metric"   },
  { code:"CL", name:"Chile",                currency:"$",  unitSystem:"metric"   },
  { code:"PE", name:"Perú",                 currency:"S/", unitSystem:"metric"   },
  { code:"EC", name:"Ecuador",              currency:"$",  unitSystem:"metric"   },
  { code:"GT", name:"Guatemala",            currency:"Q",  unitSystem:"metric"   },
  { code:"HN", name:"Honduras",             currency:"L",  unitSystem:"metric"   },
  { code:"SV", name:"El Salvador",          currency:"$",  unitSystem:"metric"   },
  { code:"CR", name:"Costa Rica",           currency:"₡",  unitSystem:"metric"   },
  { code:"DO", name:"República Dominicana", currency:"$",  unitSystem:"metric"   },
  { code:"PR", name:"Puerto Rico",          currency:"$",  unitSystem:"imperial" },
  { code:"CA", name:"Canada",               currency:"$",  unitSystem:"imperial" },
  { code:"GB", name:"United Kingdom",       currency:"£",  unitSystem:"metric"   },
  { code:"FR", name:"France",               currency:"€",  unitSystem:"metric"   },
  { code:"DE", name:"Germany",              currency:"€",  unitSystem:"metric"   },
  { code:"IT", name:"Italy",                currency:"€",  unitSystem:"metric"   },
  { code:"PT", name:"Portugal",             currency:"€",  unitSystem:"metric"   },
  { code:"BR", name:"Brasil",               currency:"R$", unitSystem:"metric"   },
  { code:"AU", name:"Australia",            currency:"$",  unitSystem:"metric"   },
  { code:"OTHER", name:"Other",             currency:"$",  unitSystem:"metric"   },
];
function getCurrencySymbol(currency) { return currency || "$"; }
// fmt(amount, currency) → "$ 12.50" style
function fmt(amount, currency="$") {
  const n = parseFloat(amount)||0;
  return `${currency}${n.toFixed(2)}`;
}
const DEFAULT_UNIT_PURCHASE_IMPERIAL = "lb";
const DEFAULT_UNIT_USE_IMPERIAL      = "lb";
const DEFAULT_UNIT_PURCHASE_METRIC   = "kg";
const DEFAULT_UNIT_USE_METRIC        = "kg";
function defaultUnits(unitSystem) {
  return unitSystem === "imperial"
    ? { unit_purchase: DEFAULT_UNIT_PURCHASE_IMPERIAL, unit_use: DEFAULT_UNIT_USE_IMPERIAL }
    : { unit_purchase: DEFAULT_UNIT_PURCHASE_METRIC,   unit_use: DEFAULT_UNIT_USE_METRIC   };
}

function unitCat(u) {
  return WEIGHT_UNITS.has(u) ? "weight" : VOLUME_UNITS.has(u) ? "volume" : COUNT_TO_CT[u] ? "count" : "";
}

// Quantity expressed in ing.unit_use, or null when it can't be converted.
// Same category converts exactly; weight <-> volume only when the ingredient has a
// density (density_g_ml, entered as "weight of 1 cup"); package units only if identical.
function strictConvert(qty, from, ing) {
  const to = ing && ing.unit_use;
  if (!from || !to) return null;
  if (from === to) return qty;
  const a = unitCat(from), b = unitCat(to);
  if (a && a === b) return convertUnits(qty, from, to);
  const d = parseFloat(ing.density_g_ml) || 0;
  if (d > 0 && ((a === "weight" && b === "volume") || (a === "volume" && b === "weight"))) {
    const base = qty * UNIT_TO_BASE[from];
    return (a === "weight" ? base / d : base * d) / UNIT_TO_BASE[to];
  }
  return null;
}

// For recipes and waste: like strictConvert, but falls back to the raw quantity (old behavior).
// ok=false flags weight <-> volume without a density, so the UI can warn.
function qtyInIngUse(qty, unit, ing) {
  if (!unit) return { qty, ok: true };
  const v = strictConvert(qty, unit, ing);
  if (v != null) return { qty: v, ok: true };
  const a = unitCat(unit), b = unitCat(ing.unit_use);
  return { qty, ok: !((a === "weight" && b === "volume") || (a === "volume" && b === "weight")) };
}

function convertUnits(qty, fromUnit, toUnit) {
  if (!fromUnit || !toUnit || fromUnit === toUnit) return qty;
  // Count ↔ count (ct ↔ dozen)
  if (COUNT_TO_CT[fromUnit] && COUNT_TO_CT[toUnit]) return qty * (COUNT_TO_CT[fromUnit] / COUNT_TO_CT[toUnit]);
  const fromBase = UNIT_TO_BASE[fromUnit];
  const toBase   = UNIT_TO_BASE[toUnit];
  if (!fromBase || !toBase) return qty; // Can't convert (count units like ct, case, etc.)
  // Both must be in the same category (weight or volume)
  const fromIsWeight = WEIGHT_UNITS.has(fromUnit);
  const toIsWeight   = WEIGHT_UNITS.has(toUnit);
  if (fromIsWeight !== toIsWeight) return qty; // Can't convert weight to volume
  return qty * (fromBase / toBase);
}

function getCostPerGram(ing) {
  const price = parseFloat(ing.price) || 0;
  const packSize = parseFloat(ing.pack_size) || 0;
  const unitUse = ing.unit_use;
  const unitPurchase = ing.unit_purchase;
  if (packSize > 0) {
    const basePerUse = UNIT_TO_BASE[unitUse] || 0;
    if (basePerUse <= 0) return price / packSize;
    return price / (packSize * basePerUse);
  }
  const basePerPurchase = UNIT_TO_BASE[unitPurchase] || 0;
  if (basePerPurchase <= 0) return price;
  return price / basePerPurchase;
}

function getCostPerBaseUnit(ing) {
  const price = parseFloat(ing.price) || 0;
  const packSize = parseFloat(ing.pack_size) || 0;
  const unitPurchase = ing.unit_purchase;
  const unitUse = ing.unit_use;
  if (packSize > 0) return price / packSize;
  if (unitPurchase === unitUse) return price;
  const converted = strictConvert(1, unitPurchase, ing);
  if (converted != null && converted > 0) return price / converted;
  return price;
}

// Quantity of a sub-recipe expressed in that sub-recipe's yield unit.
// Same-category units convert exactly. Weight ↔ volume uses grams ≈ ml (water density),
// which is what the totals already did; count/blank units are taken as-is.
function prepQtyInYieldUnit(qty, unit, yieldUnit) {
  if (COUNT_TO_CT[unit] && COUNT_TO_CT[yieldUnit]) return convertUnits(qty, unit, yieldUnit);
  const recipeBase = UNIT_TO_BASE[unit] || 0;
  const yieldBase  = UNIT_TO_BASE[yieldUnit] || 0;
  return (recipeBase > 0 && yieldBase > 0) ? qty * (recipeBase / yieldBase) : qty;
}

// How much a sub-recipe batch yields, and in which unit.
// total_yield wins; otherwise portions × portion size (in the portion unit); otherwise portions.
function prepYield(prep) {
  const ty = parseFloat(prep.total_yield);
  if (ty > 0) return { amt: ty, unit: prep.yield_unit || prep.portion_unit || "L" };
  const n = parseFloat(prep.portions) || 1;
  const ps = parseFloat(prep.portion_size);
  if (ps > 0) return { amt: n * ps, unit: prep.portion_unit || prep.yield_unit || "L" };
  return { amt: n, unit: prep.yield_unit || prep.portion_unit || "L" };
}

// How an invoice line should update an EXISTING ingredient without breaking its units.
// Returns { ok:true, price, pack_size (null = keep), costPerUse } in the ingredient's own
// units, or { ok:false, reason:"noprice"|"units" } when it can't be done safely.
function invoiceUpdatePlan(item, ex) {
  const price = parseFloat(item.unit_price) || 0;
  if (!(price > 0)) return { ok:false, reason:"noprice" };
  const pack = parseFloat(item.pack_size) || 0;
  const ip = item.unit_purchase || item.unit || "";
  const iu = item.unit_use || ip;
  const exPack = parseFloat(ex.pack_size) || 0;
  const mk = (p, pk) => ({ ok:true, price:p, pack_size:pk, costPerUse:getCostPerBaseUnit({ ...ex, price:p, pack_size: pk != null ? pk : ex.pack_size }) });
  // 1) Same purchase unit and the invoice says what's inside → its price + contents (in the ingredient's unit of use)
  if (ip === ex.unit_purchase && pack > 0) {
    const n = strictConvert(pack, iu, ex);
    if (n != null && n > 0) {
      const auto = exPack === 0 ? strictConvert(1, ex.unit_purchase, ex) : null;
      if (auto != null && Math.abs(auto - n) < 1e-9) return mk(price, null); // lb→oz converts on its own
      return mk(price, n);
    }
  }
  // 2) Same purchase unit, no contents → same structure, new price
  if (ip === ex.unit_purchase && pack === 0) return mk(price, null);
  // 3) Different units → through the cost of one unit of use, then back to the ingredient's purchase unit
  const invUnit = pack > 0 ? iu : ip;
  const perInvUnit = pack > 0 ? price / pack : price;
  const usesPerInvUnit = strictConvert(1, invUnit, ex);
  if (usesPerInvUnit != null && usesPerInvUnit > 0) {
    const cpu0 = getCostPerBaseUnit(ex), p0 = parseFloat(ex.price) || 0;
    const usesPerPurchase = (cpu0 > 0 && p0 > 0) ? p0 / cpu0
      : (exPack > 0 ? exPack : (strictConvert(1, ex.unit_purchase, ex) || 1));
    return mk((perInvUnit / usesPerInvUnit) * usesPerPurchase, null);
  }
  return { ok:false, reason:"units" };
}

function calcRecipe(recipe, ings, allRecipes=[]) {
  let pack = 0; // packaging part of the batch cost (ingredients in the PACK_CAT category)
  const raw = recipe.ingredients.reduce((s, ri) => {
    const recipeQty = parseFloat(ri.qty) || 0;
    const recipeUnit = ri.unit && ri.unit.trim() ? ri.unit : "";

    if (ri.type === "prep" && ri.prep_id) {
      const prepRecipe = allRecipes.find(r => r.id === ri.prep_id);
      if (!prepRecipe) return s;
      const prepCost = calcRecipe(prepRecipe, ings, allRecipes);
      const { amt: yieldAmt, unit: yieldUnit } = prepYield(prepRecipe);
      const costPerYieldUnit = prepCost.total / yieldAmt;
      const effectiveQty = prepQtyInYieldUnit(recipeQty, recipeUnit, yieldUnit);
      return s + effectiveQty * costPerYieldUnit;
    }

    const ing = ings.find(i => i.id === ri.ing_id);
    if (!ing) return s;

    const cost = qtyInIngUse(recipeQty, recipeUnit, ing).qty * getCostPerBaseUnit(ing);
    if (ing.category === PACK_CAT) pack += cost;
    return s + cost;
  }, 0);
  // Waste % is product lost (trim, spillage): what you buy = what you use ÷ (1 − waste%).
  // Capped at 95% so a typo can't divide by zero.
  const wPct   = Math.min(Math.max(parseFloat(recipe.waste_pct) || 0, 0), 95);
  const food   = raw - pack;
  const total  = food / (1 - wPct / 100) + pack;   // packaging is not lost to trim, so no waste % on it
  const waste  = total - raw;
  const portions = parseFloat(recipe.portions) || 1;
  const cpp    = total / portions;
  const margin = recipe.selling_price > 0 ? ((recipe.selling_price - cpp) / recipe.selling_price) * 100 : 0;
  return { raw, waste, total, cpp, margin, food, pack, packCpp: pack / portions };
}


// Which menu dishes each price rise hit, and by how much. A dish counts when its cost per
// portion with the ingredient back at its previous price is lower than now (sub-recipes included).
// crossed = the dish's food cost was within its target before the rise and is over it now.
function priceRiseImpact(ings, allRecipes) {
  const dishes = allRecipes.filter(r => r.recipe_type !== "prep" && !r.is_subrecipe);
  const now = {};
  dishes.forEach(r => { now[r.id] = calcRecipe(r, ings, allRecipes).cpp; });
  return ings
    .filter(i => (parseFloat(i.prev_price)||0) > 0 && (parseFloat(i.price)||0) > (parseFloat(i.prev_price)||0))
    .map(ing => {
      const before = ings.map(i => i.id === ing.id ? { ...i, price: i.prev_price } : i);
      const hits = [];
      dishes.forEach(r => {
        const cppAfter  = now[r.id];
        const cppBefore = calcRecipe(r, before, allRecipes).cpp;
        if (!(cppAfter - cppBefore > 0.0005)) return;
        const sp = parseFloat(r.selling_price) || 0;
        const maxFc = r.target_margin ? (100 - r.target_margin) : 30;
        const fcBefore = sp > 0 ? (cppBefore / sp) * 100 : null;
        const fcAfter  = sp > 0 ? (cppAfter / sp) * 100 : null;
        hits.push({ recipe:r, cppBefore, cppAfter, fcBefore, fcAfter, maxFc, crossed: sp > 0 && fcBefore <= maxFc && fcAfter > maxFc });
      });
      hits.sort((a,b) => (b.crossed - a.crossed) || ((b.cppAfter - b.cppBefore) - (a.cppAfter - a.cppBefore)));
      return { ing, hits, crossed: hits.filter(h => h.crossed).length };
    })
    .sort((a,b) => (b.crossed - a.crossed) || (b.hits.length - a.hits.length));
}

// Ingredient columns added by optional SQL files in _workspace/sql. If one doesn't exist
// yet in Supabase, the save is retried without it instead of failing.
const OPTIONAL_ING_COLS = ["price_history", "density_g_ml"];
async function saveIngredientRow(op, fields, id) {
  const f = { ...fields };
  const dropped = [];
  for (let i = 0; i <= OPTIONAL_ING_COLS.length; i++) {
    const res = op === "update"
      ? await supabase.from("ingredients").update(f).eq("id", id)
      : await supabase.from("ingredients").insert(f).select().single();
    const msg = (res.error && res.error.message) || "";
    const col = res.error && OPTIONAL_ING_COLS.find(c => msg.includes(c) && c in f);
    if (!col) return { ...res, dropped };
    delete f[col];
    dropped.push(col);
  }
  return { error: { message: "save failed" }, dropped };
}
function warnDensityNotSaved(dropped, fields, lang) {
  if (dropped.includes("density_g_ml") && fields.density_g_ml)
    alert(lang === "en"
      ? "Saved, except \"Weight of 1 cup\": the database needs the new column first (_workspace/sql/03-add-ingredient-density.sql)."
      : "Guardado, menos el \"Peso de 1 taza\": primero hay que agregar la columna nueva en la base de datos (_workspace/sql/03-add-ingredient-density.sql).");
}

function mColor(p) { return p >= 65 ? FC_OK : p >= 45 ? FC_WARN : FC_ERR; }
function mType(p)  { return p >= 65 ? "ok"   : p >= 45 ? "warn"    : "err";     }

// ─── shared styles ──────────────────────────────────────────────────────────
const g = {
  card:  { background:SURF,  border:`1px solid ${BDR}`, borderRadius:12, overflow:"hidden" },
  th:    { padding:"10px 12px", textAlign:"left", fontSize:12, fontWeight:500, color:TEXT2, borderBottom:`1px solid ${BDR}`, background:SURF, whiteSpace:"nowrap" },
  td:    { padding:"11px 12px", color:TEXT, borderBottom:`1px solid ${BDR}`, verticalAlign:"middle", fontSize:13 },
  inp:   { background:SURF, border:"1px solid #D1D1D6", borderRadius:10, padding:"9px 12px", color:TEXT, fontSize:window.innerWidth<768?16:13, outline:"none", width:"100%", fontFamily:"-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',system-ui,sans-serif" },
  sel:   { background:SURF, border:"1px solid #D1D1D6", borderRadius:10, padding:"9px 10px", color:TEXT, fontSize:window.innerWidth<768?16:13, outline:"none", fontFamily:"-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',system-ui,sans-serif" },
  btnP:  { background:ACCENT, color:"#fff", border:"none", borderRadius:999, padding:"9px 18px", fontSize:13, fontWeight:600, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:6, minHeight:44 },
  btnS:  { background:"rgba(120,120,128,0.12)", color:TEXT, border:"none", borderRadius:999, padding:"9px 18px", fontSize:13, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:6, minHeight:44 },
  btnI:  { background:"rgba(120,120,128,0.12)", color:TEXT, border:"none", borderRadius:8, padding:"6px 12px", fontSize:12, fontWeight:500, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:5, minHeight:36 },
  btnD:  { background:"rgba(200,49,43,0.10)", color:ACCENT, border:"none", borderRadius:8, padding:"6px 12px", fontSize:12, fontWeight:500, cursor:"pointer", display:"inline-flex", alignItems:"center", gap:5, minHeight:36 },
  badge: (t) => { const m={ok:{bg:"rgba(15,123,15,0.1)",c:FC_OK},warn:{bg:"rgba(157,93,0,0.1)",c:FC_WARN},err:{bg:"rgba(196,43,28,0.1)",c:FC_ERR},info:{bg:"rgba(0,98,204,0.1)",c:"#0062CC"},gray:{bg:SURF2,c:TEXT2}}; const v=m[t]||m.gray; return {display:"inline-flex",alignItems:"center",gap:4,background:v.bg,color:v.c,fontSize:11,padding:"2px 8px",borderRadius:99,fontWeight:600,whiteSpace:"nowrap"}; },
  catH:  (c) => ({ display:"flex",alignItems:"center",gap:10,padding:"12px 16px",background:SURF,borderBottom:`1px solid ${BDR}`,fontSize:15,fontWeight:600,color:TEXT }),
  modal: { position:"fixed",inset:0,background:"rgba(0,0,0,0.45)",display:"flex",alignItems:window.innerWidth<768?"flex-end":"center",justifyContent:"center",zIndex:999,padding:window.innerWidth<768?0:16 },
  mbox:  { background:SURF,border:`1px solid ${BDR}`,borderRadius:window.innerWidth<768?"14px 14px 0 0":"14px",padding:window.innerWidth<768?20:24,width:window.innerWidth<768?"100%":560,maxWidth:"100vw",maxHeight:window.innerWidth<768?"92vh":"92vh",overflowY:"auto",display:"flex",flexDirection:"column",gap:14,boxShadow:"0 8px 32px rgba(0,0,0,0.12)" },
  lbl:   { fontSize:12, color:TEXT2, fontWeight:500 },
  avt:   (c) => ({ width:34,height:34,borderRadius:"50%",background:`${c}18`,border:`1.5px solid ${c}44`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,fontWeight:700,color:c,flexShrink:0 }),
  pp:    (up,same) => ({ display:"inline-flex",alignItems:"center",gap:3,fontSize:11,padding:"2px 8px",borderRadius:99,fontWeight:600,background:same?SURF2:up?"rgba(196,43,28,0.08)":"rgba(15,123,15,0.08)",color:same?TEXT2:up?FC_ERR:FC_OK }),
};

const NAV = [
  { id:"dashboard",   icon:"ti-layout-dashboard", es:"Dashboard",        en:"Dashboard" },
  { id:"ingredients", icon:"ti-basket",            es:"Ingredientes",     en:"Ingredients" },
  { id:"recipes",     icon:"ti-book",              es:"Recetas",          en:"Recipes" },
  { id:"invoices",    icon:"ti-receipt",           es:"Facturas",         en:"Invoices" },
  { id:"inventory",   icon:"ti-box",               es:"Inventario",       en:"Inventory" },
  { id:"wastelog",    icon:"ti-trash",             es:"Desperdicio",      en:"Waste Log" },
  { id:"sales",       icon:"ti-chart-bar",         es:"Ventas",           en:"Sales" },
];

// ─── LOGIN ───────────────────────────────────────────────────────────────────
// ─── REGISTER ────────────────────────────────────────────────────────────────
function Register({ onBack }) {
  const { lang } = useApp();
  const es = lang === "es";
  const [step, setStep]     = useState(1); // 1=restaurant name+country, 2=admin account, 3=done
  const [restName, setRN]   = useState("");
  const [country, setCountry] = useState("US");
  const [name, setName]     = useState("");
  const [email, setEmail]   = useState("");
  const [pwd, setPwd]       = useState("");
  const [pwd2, setPwd2]     = useState("");
  const [show, setShow]     = useState(false);
  const [err, setErr]       = useState("");
  const [load, setLoad]     = useState(false);

  const selectedCountry = COUNTRIES.find(c=>c.code===country) || COUNTRIES[0];

  async function createAccount() {
    setErr("");
    if (!name.trim()) { setErr(es?"Escribe tu nombre.":"Enter your name."); return; }
    if (!email.trim()) { setErr(es?"Escribe tu correo.":"Enter your email."); return; }
    if (pwd.length < 6) { setErr(es?"La contraseña debe tener al menos 6 caracteres.":"Password must be at least 6 characters."); return; }
    if (pwd !== pwd2) { setErr(es?"Las contraseñas no coinciden.":"Passwords don't match."); return; }
    setLoad(true);
    try {
      const em = email.trim().toLowerCase();
      // 1. Email not already used by a ChefCost user
      const inUse = await supabase.rpc("email_in_use", { p_email: em });
      if (inUse.error) { setErr((es?"Error al conectar: ":"Connection error: ")+inUse.error.message); setLoad(false); return; }
      if (inUse.data) { setErr(es?"Ya existe una cuenta con este correo.":"An account with this email already exists."); setLoad(false); return; }

      // 2. Supabase Auth account (if an earlier attempt stopped halfway, sign in to it instead)
      let su = await supabase.auth.signUp({ email: em, password: pwd });
      if (su.error && /already registered|already exists/i.test(su.error.message||"")) su = await supabase.auth.signInWithPassword({ email: em, password: pwd });
      if (su.error) { setErr(isBadLogin(su.error) ? (es?"Ya existe una cuenta con este correo.":"An account with this email already exists.") : su.error.message); setLoad(false); return; }
      if (!su.data.session) { setErr(es?"Falta un ajuste en Supabase: apaga \"Confirm email\" en Authentication.":"Supabase setting needed: turn off \"Confirm email\" in Authentication."); setLoad(false); return; }

      // 3. Restaurant, admin user and settings, created together in the database
      const reg = await supabase.rpc("register_restaurant", {
        p_rest_name: restName.trim(), p_user_name: name.trim(), p_lang: lang,
        p_currency: selectedCountry.currency, p_unit_system: selectedCountry.unitSystem,
      });
      await supabase.auth.signOut();
      if (reg.error) { setErr((es?"Error creando la cuenta: ":"Error creating the account: ")+reg.error.message); setLoad(false); return; }

      setStep(3);
    } catch(e) { setErr(e.message||String(e)); }
    setLoad(false);
  }

  const logo = (
    <div style={{ textAlign:"center", display:"flex", flexDirection:"column", alignItems:"center", gap:8 }}>
      <img src="/knives-logo.png" alt="ChefCost" style={{ width:100, height:100, objectFit:"contain", display:"block" }}/>
      <div style={{ fontSize:20, fontWeight:800, letterSpacing:1, color:TEXT }}>CHEFCOST</div>
      <div style={{ fontSize:10, fontWeight:600, letterSpacing:3, color:TEXT2, textTransform:"uppercase", marginTop:-6 }}>{es?"Control de costos":"Food Cost Manager"}</div>
    </div>
  );

  // Step indicators
  const steps = es ? ["Restaurante","Cuenta","Listo"] : ["Restaurant","Account","Done"];
  const stepBar = (
    <div style={{ display:"flex", alignItems:"center", gap:0, marginBottom:4 }}>
      {steps.map((s,i) => (
        <React.Fragment key={i}>
          <div style={{ display:"flex", flexDirection:"column", alignItems:"center", gap:3 }}>
            <div style={{ width:26, height:26, borderRadius:"50%", display:"flex", alignItems:"center", justifyContent:"center", fontSize:11, fontWeight:700,
              background: step>i+1 ? ACCENT : step===i+1 ? ACCENT : BDR,
              color: step>=i+1 ? "#fff" : TEXT2 }}>
              {step>i+1 ? <i className="ti ti-check" style={{fontSize:12}}/> : i+1}
            </div>
            <div style={{ fontSize:9, color: step===i+1?ACCENT:TEXT2, fontWeight:step===i+1?600:400 }}>{s}</div>
          </div>
          {i<steps.length-1 && <div style={{ flex:1, height:2, background:step>i+1?ACCENT:BDR, margin:"0 6px", marginBottom:16 }}/>}
        </React.Fragment>
      ))}
    </div>
  );

  if (step===3) return (
    <div style={{ minHeight:"100vh", background:BG, display:"flex", alignItems:"center", justifyContent:"center", padding:20 }}>
      <div style={{ width:"100%", maxWidth:400, display:"flex", flexDirection:"column", gap:20 }}>
        <LangSwitch/>
        {logo}
        <div style={{ ...g.card, padding:28, display:"flex", flexDirection:"column", alignItems:"center", gap:16, textAlign:"center" }}>
          <div style={{ width:56, height:56, borderRadius:"50%", background:"rgba(15,123,15,0.12)", display:"flex", alignItems:"center", justifyContent:"center" }}>
            <i className="ti ti-circle-check" style={{ fontSize:30, color:FC_OK }}/>
          </div>
          <div style={{ fontSize:17, fontWeight:700 }}>{es?"¡Cuenta creada!":"Account created!"}</div>
          <div style={{ fontSize:13, color:TEXT2, lineHeight:1.5 }}>
            {es
              ? <><strong>{restName}</strong> está listo.<br/>Inicia sesión con tu correo y contraseña para empezar.</>
              : <><strong>{restName}</strong> is ready.<br/>Sign in with your email and password to get started.</>}
          </div>
          <button style={{ ...g.btnP, width:"100%", justifyContent:"center" }} onClick={onBack}>
            <i className="ti ti-login"/>{es?"Iniciar sesión":"Sign in"}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div style={{ minHeight:"100vh", background:BG, display:"flex", alignItems:"center", justifyContent:"center", padding:20 }}>
      <div style={{ width:"100%", maxWidth:400, display:"flex", flexDirection:"column", gap:20 }}>
        <LangSwitch/>
        {logo}
        <div style={{ ...g.card, padding:24, display:"flex", flexDirection:"column", gap:16 }}>
          <div>
            <div style={{ fontSize:15, fontWeight:700, marginBottom:2 }}>{es?"Crea tu cuenta":"Create your account"}</div>
            <div style={{ fontSize:12, color:TEXT2 }}>{es?"Prueba gratis, sin tarjeta de crédito":"Free trial — no credit card required"}</div>
          </div>

          {stepBar}

          {err && (
            <div style={{ background:"rgba(196,43,28,0.1)", border:"1px solid rgba(196,43,28,0.25)", borderRadius:8, padding:"9px 13px", fontSize:12, color:"#C42B1C" }}>
              <i className="ti ti-alert-circle" style={{ marginRight:6 }}/>{err}
            </div>
          )}

          {step===1 && (
            <>
              <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                <label style={g.lbl} htmlFor="regRest">{es?"Nombre del restaurante":"Restaurant name"}</label>
                <input id="regRest" style={g.inp} placeholder={es?"ej. Patty Hustle":"e.g. Patty Hustle"} value={restName}
                  onChange={e=>{setRN(e.target.value);setErr("");}}
                  onKeyDown={e=>e.key==="Enter"&&restName.trim()&&setStep(2)}
                  autoFocus/>
                <div style={{ fontSize:11, color:TEXT2 }}>{es?"Es lo que tu equipo verá en la app.":"This is what your team will see in the app."}</div>
              </div>
              <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                <label style={g.lbl} htmlFor="regCountry">{es?"País / Región":"Country / Region"}</label>
                <select id="regCountry" style={g.inp} value={country} onChange={e=>setCountry(e.target.value)}>
                  {COUNTRIES.map(c=>(
                    <option key={c.code} value={c.code}>{countryName(c, lang)}</option>
                  ))}
                </select>
                <div style={{ fontSize:11, color:TEXT2, display:"flex", gap:12 }}>
                  <span>{es?"Moneda":"Currency"}: <strong>{selectedCountry.currency}</strong></span>
                  <span>{es?"Unidades":"Units"}: <strong>{selectedCountry.unitSystem === "imperial" ? (es?"Imperial (lb, oz)":"Imperial (lb, oz)") : (es?"Métrico (kg, g)":"Metric (kg, g)")}</strong></span>
                </div>
              </div>
              <button style={{ ...g.btnP, width:"100%", justifyContent:"center", opacity:restName.trim()?1:0.5 }}
                onClick={()=>{ if(!restName.trim()){setErr(es?"Escribe el nombre de tu restaurante.":"Enter your restaurant name.");return;} setStep(2); }}
                disabled={!restName.trim()}>
                {es?"Continuar":"Continue"} <i className="ti ti-arrow-right"/>
              </button>
            </>
          )}

          {step===2 && (
            <>
              <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
                <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                  <label style={g.lbl} htmlFor="regName">{es?"Tu nombre":"Your name"}</label>
                  <input id="regName" style={g.inp} placeholder="Maria Garcia" value={name} onChange={e=>{setName(e.target.value);setErr("");}} autoFocus/>
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                  <label style={g.lbl} htmlFor="regEmail">{es?"Correo":"Email"}</label>
                  <input id="regEmail" style={g.inp} type="email" placeholder={es?"tu@restaurante.com":"you@restaurant.com"} value={email} onChange={e=>{setEmail(e.target.value);setErr("");}}/>
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                  <label style={g.lbl} htmlFor="regPwd">{es?"Contraseña":"Password"}</label>
                  <div style={{ position:"relative" }}>
                    <input id="regPwd" style={{ ...g.inp, paddingRight:48 }} type={show?"text":"password"} placeholder={es?"Mínimo 6 caracteres":"Min 6 characters"} value={pwd}
                      onChange={e=>{setPwd(e.target.value);setErr("");}}/>
                    <button type="button" style={{ position:"absolute", right:2, top:"50%", transform:"translateY(-50%)", width:44, height:44, display:"flex", alignItems:"center", justifyContent:"center", background:"none", border:"none", color:TEXT2, cursor:"pointer", borderRadius:10 }}
                      onClick={()=>setShow(v=>!v)} aria-label={show?(es?"Ocultar contraseña":"Hide password"):(es?"Mostrar contraseña":"Show password")} title={show?(es?"Ocultar contraseña":"Hide password"):(es?"Mostrar contraseña":"Show password")} aria-pressed={show}><i className={`ti ${show?"ti-eye-off":"ti-eye"}`} style={{ fontSize:20 }}/></button>
                  </div>
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
                  <label style={g.lbl} htmlFor="regPwd2">{es?"Confirma la contraseña":"Confirm password"}</label>
                  <input id="regPwd2" style={g.inp} type={show?"text":"password"} placeholder={es?"Repite la contraseña":"Repeat password"} value={pwd2}
                    onChange={e=>{setPwd2(e.target.value);setErr("");}}
                    onKeyDown={e=>e.key==="Enter"&&createAccount()}/>
                </div>
              </div>
              <div style={{ display:"flex", gap:8 }}>
                <button style={{ ...g.btnS, flex:0 }} onClick={()=>setStep(1)} aria-label={es?"Atrás":"Back"}>
                  <i className="ti ti-arrow-left"/>
                </button>
                <button style={{ ...g.btnP, flex:1, justifyContent:"center", opacity:load?0.7:1 }} onClick={createAccount} disabled={load}>
                  {load
                    ? <><i className="ti ti-loader-2" style={{ animation:"spin 0.8s linear infinite" }}/>{es?"Creando...":"Creating..."}</>
                    : <><i className="ti ti-check"/>{es?"Crear cuenta":"Create account"}</>
                  }
                </button>
              </div>
            </>
          )}
        </div>

        <div style={{ textAlign:"center" }}>
          <button style={{ background:"none", border:"none", color:TEXT2, fontSize:12, cursor:"pointer", textDecoration:"underline" }} onClick={onBack}>
            ← {es?"Volver a iniciar sesión":"Back to sign in"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ES | EN switch for the login and sign-up screens (before app_settings is loaded)
function LangSwitch() {
  const { lang, setLang } = useApp();
  const pick = (l) => { setLang(l); try { localStorage.setItem("chefcost_lang", l); } catch(e) {} };
  return (
    <div role="group" aria-label={lang==="es"?"Idioma":"Language"} style={{ display:"grid", gridTemplateColumns:"repeat(2,minmax(0,1fr))", background:"rgba(120,120,128,0.12)", borderRadius:9, padding:2, width:120, alignSelf:"center" }}>
      {[["es","ES"],["en","EN"]].map(([l,label]) => (
        <button key={l} type="button" onClick={()=>pick(l)} aria-pressed={lang===l}
          style={{ height:30, border:"none", borderRadius:7, cursor:"pointer", fontSize:13, fontWeight:lang===l?600:500,
            background:lang===l?SURF:"transparent", color:TEXT, boxShadow:lang===l?"0 1px 3px rgba(0,0,0,0.12)":"none" }}>
          {label}
        </button>
      ))}
    </div>
  );
}

// Country name in the user's language (falls back to the list's own name)
function countryName(c, lang) {
  if (c.code === "OTHER") return lang==="es" ? "Otro" : "Other";
  try { return new Intl.DisplayNames([lang], { type:"region" }).of(c.code) || c.name; } catch(e) { return c.name; }
}

// ─── ONBOARDING WIZARD ───────────────────────────────────────────────────────
function Onboarding({ onDone }) {
  const { lang, setPage, currentUser, unitSystem, ingredients, setIngredients } = useApp();
  const [step, setStep] = useState(1); // 1=welcome, 2=ingredient, 3=recipe, 4=done
  const _odu = defaultUnits(unitSystem);
  const [ing, setIng]   = useState({ name:"", category:"", supplier:"", unit_purchase:_odu.unit_purchase, unit_use:_odu.unit_use, price:"", pack_size:"" });
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr]   = useState("");

  const isEs = lang === "es";

  async function saveIngredient() {
    if (!ing.name.trim()) { setErr(isEs ? "Necesitas un nombre." : "Name is required."); return; }
    if (!ing.price || isNaN(parseFloat(ing.price))) { setErr(isEs ? "Ingresa el precio." : "Enter a price."); return; }
    setSaving(true);
    setErr("");
    const rid = currentUser?.restaurant_id;
    const row = {
      name: ing.name.trim(),
      category: ing.category || (isEs ? "General" : "General"),
      supplier: ing.supplier || "",
      unit_purchase: ing.unit_purchase,
      unit_use: ing.unit_use,
      price: parseFloat(ing.price),
      prev_price: parseFloat(ing.price),
      pack_size: parseFloat(ing.pack_size) || null,
      restaurant_id: rid,
    };
    const { data, error } = await supabase.from("ingredients").insert(row).select().single();
    setSaving(false);
    if (error) { setErr(error.message); return; }
    setIngredients(prev => [...prev, data]);
    setSaved(true);
    setTimeout(() => setStep(3), 900);
  }

  // Overlay container
  const overlay = {
    position:"fixed", inset:0, background:"rgba(0,0,0,0.45)", zIndex:2000,
    display:"flex", alignItems:"center", justifyContent:"center", padding:20,
  };
  const card = {
    background:SURF, borderRadius:16, padding:"32px 28px", width:"100%", maxWidth:460,
    boxShadow:"0 20px 60px rgba(0,0,0,0.25)", position:"relative",
  };
  const stepDot = (n) => ({
    width:8, height:8, borderRadius:"50%",
    background: step >= n ? ACCENT : BDR,
    transition:"background 0.3s",
  });

  return (
    <div style={overlay}>
      <div style={card}>
        {/* Progress dots */}
        <div style={{ display:"flex", gap:6, justifyContent:"center", marginBottom:28 }}>
          {[1,2,3,4].map(n => <div key={n} style={stepDot(n)}/>)}
        </div>

        {/* STEP 1 — Welcome */}
        {step === 1 && (
          <div style={{ textAlign:"center" }}>
            <div aria-hidden="true" style={{ width:72, height:72, borderRadius:20, background:"rgba(200,49,43,0.10)", display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 12px" }}><i className="ti ti-chef-hat" style={{ fontSize:38, color:ACCENT }}/></div>
            <div style={{ fontSize:20, fontWeight:700, color:TEXT, marginBottom:8 }}>
              {isEs ? "¡Bienvenido a ChefCost!" : "Welcome to ChefCost!"}
            </div>
            <div style={{ fontSize:13, color:TEXT2, lineHeight:1.6, marginBottom:24 }}>
              {isEs
                ? "Vamos a configurar tu restaurante en 3 pasos rápidos. Solo toma 2 minutos."
                : "Let's set up your restaurant in 3 quick steps. It only takes 2 minutes."}
            </div>
            <div style={{ display:"flex", flexDirection:"column", gap:10, marginBottom:20 }}>
              {[
                { icon:"ti-carrot", text: isEs ? "Agregar tu primer ingrediente" : "Add your first ingredient" },
                { icon:"ti-book-2", text: isEs ? "Crear tu primera receta" : "Create your first recipe" },
                { icon:"ti-chart-bar", text: isEs ? "Ver tu tablero de costos" : "See your cost dashboard" },
              ].map((item,i) => (
                <div key={i} style={{ display:"flex", alignItems:"center", gap:12, background:BG, borderRadius:8, padding:"10px 14px" }}>
                  <div style={{ width:32, height:32, background:`${ACCENT}15`, borderRadius:8, display:"flex", alignItems:"center", justifyContent:"center" }}>
                    <i className={`ti ${item.icon}`} style={{ fontSize:16, color:ACCENT }}/>
                  </div>
                  <span style={{ fontSize:13, color:TEXT, fontWeight:500 }}>{item.text}</span>
                </div>
              ))}
            </div>
            <button style={{ ...g.btnP, width:"100%", justifyContent:"center", fontSize:14, padding:"11px 0" }} onClick={()=>setStep(2)}>
              {isEs ? "Empezar →" : "Get started →"}
            </button>
            <button style={{ background:"none", border:"none", color:TEXT2, fontSize:12, cursor:"pointer", marginTop:10, textDecoration:"underline" }} onClick={onDone}>
              {isEs ? "Saltar por ahora" : "Skip for now"}
            </button>
          </div>
        )}

        {/* STEP 2 — Add first ingredient */}
        {step === 2 && (
          <div>
            <div style={{ fontSize:18, fontWeight:700, color:TEXT, marginBottom:4 }}>
              {isEs ? "Agrega tu primer ingrediente" : "Add your first ingredient"}
            </div>
            <div style={{ fontSize:12, color:TEXT2, marginBottom:18 }}>
              {isEs ? "Por ejemplo: Pollo, Cebolla, Aceite..." : "For example: Chicken, Onion, Oil..."}
            </div>
            <div style={{ display:"flex", flexDirection:"column", gap:12 }}>
              <div>
                <label style={g.lbl}>{isEs ? "Nombre del ingrediente *" : "Ingredient name *"}</label>
                <input style={g.inp} placeholder={isEs ? "ej. Pechuga de pollo" : "e.g. Chicken breast"} value={ing.name} onChange={e=>setIng(p=>({...p,name:e.target.value}))} autoFocus/>
              </div>
              <div style={{ display:"flex", gap:10 }}>
                <div style={{ flex:1 }}>
                  <label style={g.lbl}>{isEs ? "Precio ($) *" : "Price ($) *"}</label>
                  <input style={g.inp} type="text" inputMode="decimal" placeholder="0.00" value={ing.price} onChange={e=>setIng(p=>({...p,price:e.target.value}))}/>
                </div>
                <div style={{ flex:1 }}>
                  <label style={g.lbl}>{isEs ? "Unidad de compra" : "Purchase unit"}</label>
                  <select style={g.sel} value={ing.unit_purchase} onChange={e=>setIng(p=>({...p,unit_purchase:e.target.value,unit_use:e.target.value}))}>
                    {getUnits(lang).map(u=><option key={u}>{u}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label style={g.lbl}>{isEs ? "Proveedor (opcional)" : "Supplier (optional)"}</label>
                <input style={g.inp} placeholder={isEs ? "ej. Restaurant Depot" : "e.g. Restaurant Depot"} value={ing.supplier} onChange={e=>setIng(p=>({...p,supplier:e.target.value}))}/>
              </div>
            </div>
            {err && <div style={{ fontSize:12, color:FC_ERR, marginTop:8 }}>{err}</div>}
            {saved && <div style={{ fontSize:12, color:FC_OK, marginTop:8 }}>✓ {isEs ? "¡Guardado!" : "Saved!"}</div>}
            <div style={{ display:"flex", gap:8, marginTop:18 }}>
              <button style={{ ...g.btnS, flex:"none" }} onClick={()=>setStep(1)}>←</button>
              <button style={{ ...g.btnP, flex:1, justifyContent:"center" }} onClick={saveIngredient} disabled={saving}>
                {saving ? (isEs ? "Guardando..." : "Saving...") : (isEs ? "Guardar y continuar →" : "Save & continue →")}
              </button>
            </div>
            <button style={{ background:"none", border:"none", color:TEXT2, fontSize:12, cursor:"pointer", marginTop:10, textDecoration:"underline", display:"block", width:"100%", textAlign:"center" }} onClick={()=>setStep(3)}>
              {isEs ? "Saltar este paso" : "Skip this step"}
            </button>
          </div>
        )}

        {/* STEP 3 — Go create a recipe */}
        {step === 3 && (
          <div style={{ textAlign:"center" }}>
            <div aria-hidden="true" style={{ width:72, height:72, borderRadius:20, background:"rgba(200,49,43,0.10)", display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 12px" }}><i className="ti ti-book" style={{ fontSize:38, color:ACCENT }}/></div>
            <div style={{ fontSize:18, fontWeight:700, color:TEXT, marginBottom:8 }}>
              {isEs ? "¡Perfecto! Ahora una receta" : "Great! Now create a recipe"}
            </div>
            <div style={{ fontSize:13, color:TEXT2, lineHeight:1.6, marginBottom:24 }}>
              {isEs
                ? "Las recetas calculan tu costo por porción automáticamente. Empieza con tu plato estrella."
                : "Recipes auto-calculate your cost per portion. Start with your signature dish."}
            </div>
            <button style={{ ...g.btnP, width:"100%", justifyContent:"center", fontSize:14, padding:"11px 0", marginBottom:10 }} onClick={()=>{ onDone(); setPage("recipes"); }}>
              <i className="ti ti-book-2" style={{ fontSize:16 }}/>{isEs ? "Ir a Recetas" : "Go to Recipes"}
            </button>
            <button style={{ ...g.btnS, width:"100%", justifyContent:"center", fontSize:13, padding:"10px 0" }} onClick={()=>setStep(4)}>
              {isEs ? "Lo haré después" : "I'll do this later"}
            </button>
          </div>
        )}

        {/* STEP 4 — Done */}
        {step === 4 && (
          <div style={{ textAlign:"center" }}>
            <div aria-hidden="true" style={{ width:72, height:72, borderRadius:20, background:"rgba(200,49,43,0.10)", display:"flex", alignItems:"center", justifyContent:"center", margin:"0 auto 12px" }}><i className="ti ti-confetti" style={{ fontSize:38, color:ACCENT }}/></div>
            <div style={{ fontSize:20, fontWeight:700, color:TEXT, marginBottom:8 }}>
              {isEs ? "¡Todo listo!" : "You're all set!"}
            </div>
            <div style={{ fontSize:13, color:TEXT2, lineHeight:1.6, marginBottom:24 }}>
              {isEs
                ? "Tu restaurante está configurado. Puedes agregar más ingredientes y recetas en cualquier momento."
                : "Your restaurant is configured. You can add more ingredients and recipes anytime."}
            </div>
            <button style={{ ...g.btnP, width:"100%", justifyContent:"center", fontSize:14, padding:"11px 0" }} onClick={onDone}>
              <i className="ti ti-layout-dashboard" style={{ fontSize:16 }}/>{isEs ? "Ver mi tablero" : "View my dashboard"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─── LOGIN ────────────────────────────────────────────────────────────────────
function Login() {
  const { setUser, lang } = useApp();
  const [email, setEmail] = useState("");
  const [pwd,   setPwd]   = useState("");
  const [show,  setShow]  = useState(false);
  const [err,   setErr]   = useState("");
  const [load,  setLoad]  = useState(false);
  const [showReg, setShowReg] = useState(false);

  if (showReg) return <Register onBack={()=>setShowReg(false)}/>;

  async function login() {
    const es = lang === "es";
    const em = email.trim().toLowerCase();
    const fail = (msg) => { setErr(msg); setLoad(false); };
    const connErr = es ? "Error al conectar. Intenta de nuevo." : "Connection error. Try again.";
    const badPwd  = es ? "Correo o contraseña incorrectos" : "Incorrect email or password";
    setErr(""); setLoad(true);
    try {
      let { error } = await supabase.auth.signInWithPassword({ email: em, password: pwd });
      if (isBadLogin(error)) {
        // First sign-in since the security update: the database checks the old password,
        // then the Supabase account is created with that same password.
        const claim = await supabase.rpc("legacy_claim", { p_email: em, p_password: pwd });
        if (claim.error) return fail(connErr + " (" + (claim.error.message || claim.error.code) + ")");
        if (claim.data !== true) return fail(badPwd);
        const su = await supabase.auth.signUp({ email: em, password: pwd });
        if (su.error) return fail(/at least|weak|short/i.test(su.error.message||"") ? (es ? "Tu contraseña es muy corta para el nuevo sistema (mínimo 6 caracteres). Pídele al administrador que te ponga una nueva." : "Your password is too short for the new system (6 characters minimum). Ask your administrator to set a new one.") : su.error.message);
        if (!su.data.session) return fail(es ? "Falta un ajuste en Supabase: apaga \"Confirm email\" en Authentication." : "Supabase setting needed: turn off \"Confirm email\" in Authentication.");
        error = null;
      }
      if (error) return fail(connErr + " (" + (error.message || error.code) + ")");
      const profile = await loadProfile();
      if (!profile) { await supabase.auth.signOut(); return fail(es ? "Tu cuenta no está enlazada a un restaurante. Habla con el administrador." : "Your account is not linked to a restaurant. Contact your administrator."); }
      setUser(profile);
    } catch (e) { fail(connErr + " (" + (e.message || String(e)) + ")"); }
  }

  return (
    <div style={{ minHeight:"100vh", background:BG, display:"flex", alignItems:"center", justifyContent:"center", padding:20 }}>
      <div style={{ width:"100%", maxWidth:400, display:"flex", flexDirection:"column", gap:20 }}>
        <LangSwitch/>

        <div style={{ textAlign:"center", display:"flex", flexDirection:"column", alignItems:"center", gap:8 }}>
          <img src="/knives-logo.png" alt="ChefCost" style={{ width:120, height:120, objectFit:"contain", display:"block" }}/>
          <div style={{ fontSize:20, fontWeight:800, letterSpacing:1, color:TEXT }}>CHEFCOST</div>
          <div style={{ fontSize:10, fontWeight:600, letterSpacing:3, color:TEXT2, textTransform:"uppercase", marginTop:-6 }}>{lang==="es"?"Control de costos":"Food Cost Manager"}</div>
        </div>

        <div style={{ ...g.card, padding:24, display:"flex", flexDirection:"column", gap:14 }}>
          <div>
            <div style={{ fontSize:15, fontWeight:700, marginBottom:4 }}>{lang==="es"?"Bienvenido a ChefCost":"Welcome to ChefCost"}</div>
            <div style={{ fontSize:12, color:TEXT2 }}>{lang==="es"?"Ingresa tus credenciales":"Enter your credentials"}</div>
          </div>

          {err && (
            <div style={{ background:"rgba(196,43,28,0.1)", border:"1px solid rgba(196,43,28,0.25)", borderRadius:8, padding:"9px 13px", fontSize:12, color:"#C42B1C" }}>
              <i className="ti ti-alert-circle" style={{ marginRight:6 }}/>{err}
            </div>
          )}

          <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
            <label style={g.lbl} htmlFor="loginEmail">{lang==="es"?"Correo":"Email"}</label>
            <input id="loginEmail" style={g.inp} type="email" autoComplete="email" placeholder={lang==="es"?"correo@ejemplo.com":"email@example.com"} value={email}
              onChange={e => { setEmail(e.target.value); setErr(""); }}
              onKeyDown={e => e.key === "Enter" && login()} />
          </div>

          <div style={{ display:"flex", flexDirection:"column", gap:5 }}>
            <label style={g.lbl} htmlFor="loginPwd">{lang==="es"?"Contraseña":"Password"}</label>
            <div style={{ position:"relative" }}>
              <input id="loginPwd" style={{ ...g.inp, paddingRight:48 }} type={show?"text":"password"} autoComplete="current-password" placeholder="••••••••" value={pwd}
                onChange={e => { setPwd(e.target.value); setErr(""); }}
                onKeyDown={e => e.key === "Enter" && login()} />
              <button type="button" style={{ position:"absolute", right:2, top:"50%", transform:"translateY(-50%)", width:44, height:44, display:"flex", alignItems:"center", justifyContent:"center", background:"none", border:"none", color:TEXT2, cursor:"pointer", borderRadius:10 }}
                onClick={() => setShow(v => !v)}
                aria-label={show ? (lang==="es"?"Ocultar contraseña":"Hide password") : (lang==="es"?"Mostrar contraseña":"Show password")}
                title={show ? (lang==="es"?"Ocultar contraseña":"Hide password") : (lang==="es"?"Mostrar contraseña":"Show password")}
                aria-pressed={show}>
                <i className={`ti ${show?"ti-eye-off":"ti-eye"}`} style={{ fontSize:20 }}/>
              </button>
            </div>
          </div>

          <button style={{ ...g.btnP, width:"100%", justifyContent:"center", opacity:load?0.7:1 }} onClick={login} disabled={load}>
            {load
              ? <><i className="ti ti-loader-2" style={{ animation:"spin 0.8s linear infinite" }}/>{lang==="es"?"Verificando...":"Verifying..."}</>
              : <><i className="ti ti-login"/>{lang==="es"?"Ingresar":"Sign in"}</>
            }
          </button>
        </div>

        <div style={{ textAlign:"center" }}>
          <div style={{ fontSize:12, color:TEXT2, marginBottom:6 }}>{lang==="es"?"¿Restaurante nuevo?":"New restaurant?"}</div>
          <button style={{ ...g.btnS, fontSize:12, width:"100%", justifyContent:"center" }} onClick={()=>setShowReg(true)}>
            <i className="ti ti-building-store"/>{lang==="es"?"Crea una cuenta gratis":"Create a free account"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── DASHBOARD ───────────────────────────────────────────────────────────────
function Dashboard() {
  const { ingredients, recipes, lang, currency, setPage, inventoryDate, plan, currentUser, setSettingsTab } = useApp();
  const isMobile = useIsMobile();
  const [showAlerts, setShowAlerts] = useState(false);
  const premium = hasPremium(plan);
  const calcs    = recipes.map(r => ({ ...r, ...calcRecipe(r, ingredients, recipes) }));
  const menuDishes = calcs.filter(r => r.recipe_type !== "prep" && !r.is_subrecipe);
  const impact   = priceRiseImpact(ingredients, recipes);
  const priceUp  = impact.map(x => x.ing);
  const hitDishes     = new Set(impact.flatMap(x => x.hits.map(h => h.recipe.id)));
  const crossedDishes = new Set(impact.flatMap(x => x.hits.filter(h => h.crossed).map(h => h.recipe.id)));
  const avgCost  = menuDishes.length ? menuDishes.reduce((s,r)=>s+r.cpp,0)/menuDishes.length : 0;
  // Dishes where actual food cost % exceeds target (default: target margin 70% → max food cost 30%)
  const offTarget = menuDishes.filter(r => {
    if (!r.selling_price || parseFloat(r.selling_price) <= 0 || r.cpp <= 0) return false;
    const fc = (r.cpp / parseFloat(r.selling_price)) * 100;
    const maxFc = r.target_margin ? (100 - r.target_margin) : 30;
    return fc > maxFc;
  });
  const topDish  = menuDishes.length ? [...menuDishes].sort((a,b)=>b.margin-a.margin)[0] : null;
  const sorted   = [...menuDishes].sort((a,b)=>b.margin-a.margin);

  // Food cost % = cost / sell price * 100
  const fcPct = topDish && topDish.selling_price > 0 ? (topDish.cpp / topDish.selling_price) * 100 : 0;
  const fcColor = fcPct <= 30 ? FC_OK : fcPct <= 40 ? FC_WARN : FC_ERR;
  const fcBarW  = Math.min(fcPct, 100);

  return (
    <div style={{ padding: isMobile?12:20, display:"flex", flexDirection:"column", gap:12 }}>

      {/* ── Price alerts modal ── */}
      {showAlerts && (
        <div style={g.modal} onClick={()=>setShowAlerts(false)}>
          <div style={{ ...g.mbox, maxWidth:480 }} onClick={e=>e.stopPropagation()}>
            <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between" }}>
              <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                <i className="ti ti-trending-up" style={{ fontSize:18, color:FC_ERR }}/>
                <span style={{ fontSize:15, fontWeight:700, color:TEXT }}>{lang==="en"?"Price Alerts":"Alertas de Precio"}</span>
              </div>
              <button onClick={()=>setShowAlerts(false)} aria-label={lang==="en"?"Close":"Cerrar"} style={{ ...g.btnI, width:32, height:32, minHeight:32, padding:0, justifyContent:"center", borderRadius:"50%" }}><i className="ti ti-x" style={{ fontSize:16 }}/></button>
            </div>
            <div style={{ fontSize:13, color:TEXT2 }}>
              {lang==="en"
                ? `${priceUp.length} ingredient${priceUp.length===1?"":"s"} went up in price` + (hitDishes.size ? ` and affect${priceUp.length===1?"s":""} ${hitDishes.size} menu dish${hitDishes.size===1?"":"es"}.` : ".")
                : `${priceUp.length} ingrediente${priceUp.length===1?"":"s"} subi${priceUp.length===1?"ó":"eron"} de precio` + (hitDishes.size ? ` y afecta${priceUp.length===1?"":"n"} ${hitDishes.size} plato${hitDishes.size===1?"":"s"} del menú.` : ".")}
            </div>
            <div style={{ display:"flex", flexDirection:"column" }}>
              {impact.map(({ ing, hits }) => {
                const d = priceDiff(parseFloat(ing.price), parseFloat(ing.prev_price));
                return (
                  <div key={ing.id} style={{ padding:"12px 0", borderBottom:`1px solid ${BDR}` }}>
                    <div style={{ display:"flex", alignItems:"center", gap:12 }}>
                      <div style={{ flex:1, minWidth:0 }}>
                        <div style={{ fontSize:14, fontWeight:600, color:TEXT }}>{ing.name}</div>
                        <div style={{ fontSize:12, color:TEXT2, marginTop:2 }}>
                          <span style={{ textDecoration:"line-through" }}>{fmt(ing.prev_price,currency)}</span>
                          {" → "}
                          <span style={{ fontWeight:600, color:TEXT }}>{fmt(ing.price,currency)}</span>
                          {ing.unit_purchase && <span> / {translateUnit(ing.unit_purchase, lang)}</span>}
                        </div>
                      </div>
                      <span style={g.pp(true, false)}>+{d.pct}%</span>
                    </div>
                    {hits.length === 0 ? (
                      <div style={{ fontSize:12, color:TEXT2, marginTop:6 }}>{lang==="en"?"Not used in any menu dish.":"No se usa en ningún plato del menú."}</div>
                    ) : (
                      <div style={{ marginTop:8, background:SURF2, borderRadius:10, padding:"8px 12px", display:"flex", flexDirection:"column", gap:8 }}>
                        <div style={{ display:"flex", fontSize:11, color:TEXT2, gap:8 }}>
                          <span style={{ flex:1 }}>{lang==="en"?"Dishes affected":"Platos afectados"}</span>
                          <span>{lang==="en"?"Cost / portion":"Costo / porción"}</span>
                          <span style={{ width:52, textAlign:"right" }}>Food cost</span>
                        </div>
                        {hits.map(h => {
                          const over = h.fcAfter != null && h.fcAfter > h.maxFc;
                          return (
                            <div key={h.recipe.id}>
                              <div style={{ display:"flex", alignItems:"baseline", gap:8, fontSize:13 }}>
                                <span style={{ flex:1, minWidth:0, color:TEXT, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{lang==="en"&&h.recipe.name_en?h.recipe.name_en:h.recipe.name}</span>
                                <span style={{ color:TEXT2, whiteSpace:"nowrap" }}>{fmt(h.cppBefore,currency)} → <b style={{ color:TEXT, fontWeight:600 }}>{fmt(h.cppAfter,currency)}</b></span>
                                <span style={{ width:52, textAlign:"right", whiteSpace:"nowrap", fontWeight:600, color: h.fcAfter==null ? TEXT2 : over ? FC_ERR : TEXT }}>{h.fcAfter==null ? "—" : `${h.fcAfter.toFixed(1)}%`}</span>
                              </div>
                              {h.crossed && (
                                <div style={{ fontSize:11, color:FC_ERR, marginTop:2, display:"flex", alignItems:"center", gap:4 }}>
                                  <i className="ti ti-alert-triangle" aria-hidden="true" style={{ fontSize:12 }}/>
                                  {lang==="en"
                                    ? `Went over its ${h.maxFc}% target (was ${h.fcBefore.toFixed(1)}%)`
                                    : `Pasó su meta de ${h.maxFc}% (estaba en ${h.fcBefore.toFixed(1)}%)`}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {crossedDishes.size > 0 && (
              <button style={g.btnP} onClick={()=>{ setShowAlerts(false); setPage("recipes"); }}>
                {lang==="en"?"Review prices in Recipes":"Revisar precios en Recetas"}
              </button>
            )}
            <button style={g.btnS} onClick={()=>setShowAlerts(false)}>
              {lang==="en"?"Close":"Cerrar"}
            </button>
          </div>
        </div>
      )}


      {/* ── Inventory countdown banner ── */}
      {inventoryDate && (()=>{
        const today = new Date(); today.setHours(0,0,0,0);
        const target = new Date(inventoryDate + "T00:00:00");
        const diffMs = target - today;
        const days = Math.round(diffMs / 86400000);
        if (days < 0) return null; // past date, don't show
        const isToday = days === 0;
        const color = isToday ? ACCENT : days <= 3 ? FC_WARN : TEXT;
        return (
          <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"12px 16px", display:"flex", alignItems:"center", gap:12, cursor:"pointer" }} onClick={()=>setPage("inventory")}>
            <i className="ti ti-calendar-event" style={{ fontSize:20, color:isToday?ACCENT:days<=3?FC_WARN:ACCENT, flexShrink:0 }}/>
            <div style={{ flex:1, fontSize:14, fontWeight:600, color }}>
              {isToday
                ? (lang==="en"?"Today is inventory day":"Hoy es día de inventario")
                : (lang==="en"
                    ? `${days} day${days===1?"":"s"} until inventory`
                    : `Faltan ${days} día${days===1?"":"s"} para inventario`)}
            </div>
            <i className="ti ti-chevron-right" style={{ fontSize:16, color:"#C7C7CC" }}/>
          </div>
        );
      })()}

      {/* ── KPI row ── */}
      {(() => {
        const unpriced = menuDishes.filter(r=>!r.selling_price||parseFloat(r.selling_price)===0);
        const kpis = [
          { icon:"ti-basket",       label:lang==="en"?"Ingredients":"Ingredientes",  value:ingredients.length,            sub:lang==="en"?"registered":"registrados",   color:TEXT },
          { icon:"ti-book",         label:lang==="en"?"Menu dishes":"Platos",        value:menuDishes.length,             sub:lang==="en"?"in menu":"en menú",           color:TEXT },
          { icon:"ti-currency-dollar", label:lang==="en"?"Avg cost":"Costo prom.",  value:fmt(avgCost,currency),         sub:lang==="en"?"per portion":"por porción",    color:TEXT },
          { icon:"ti-trending-up",  label:lang==="en"?"Price alerts":"Alertas",     value:priceUp.length,                sub: hitDishes.size>0 ? (lang==="en" ? `${hitDishes.size} dish${hitDishes.size===1?"":"es"} affected` : `${hitDishes.size} plato${hitDishes.size===1?"":"s"} afectado${hitDishes.size===1?"":"s"}`) : (lang==="en"?"rose in price":"subieron de precio"), color:priceUp.length>0?FC_ERR:FC_OK, onClick: priceUp.length>0?()=>setShowAlerts(true):null },
        ].map(k => (premium || k.icon !== "ti-trending-up") ? k : {
          ...k, value:<i className="ti ti-lock" aria-label="Premium" style={{ fontSize:24, color:TEXT2 }}/>, color:TEXT2,
          sub: lang==="en" ? "Premium plan" : "Plan Premium",
          onClick: currentUser?.role==="admin" ? () => { setSettingsTab("billing"); setPage("settings"); } : null,
        });
        return (
          <div style={{ display:"flex", flexDirection:"column", gap:8 }}>
            <div style={{ display:"grid", gridTemplateColumns:`repeat(${isMobile?2:4},1fr)`, gap:8 }}>
              {kpis.map((s,i) => (
                <div key={i} onClick={s.onClick||undefined} role={s.onClick?"button":undefined} tabIndex={s.onClick?0:undefined} onKeyDown={s.onClick?(e=>{ if(e.key==="Enter"||e.key===" ") s.onClick(); }):undefined} style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"14px 16px", cursor:s.onClick?"pointer":"default", position:"relative" }}>
                  <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:6 }}>
                    <i className={`ti ${s.icon}`} aria-hidden="true" style={{ fontSize:15, color:TEXT2 }}/>
                    <span style={{ fontSize:13, color:TEXT2 }}>{s.label}</span>
                    {s.onClick && <i className="ti ti-chevron-right" aria-hidden="true" style={{ fontSize:15, color:"#C7C7CC", marginLeft:"auto" }}/>}
                  </div>
                  <div style={{ fontSize:26, fontWeight:700, color:s.color, lineHeight:1.1 }}>{s.value}</div>
                  <div style={{ fontSize:12, color:TEXT2, marginTop:4 }}>{s.sub}</div>
                </div>
              ))}
            </div>
            {/* Unpriced recipes alert banner */}
            {unpriced.length > 0 && (
              <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"12px 16px", display:"flex", alignItems:"center", gap:12, cursor:"pointer" }} onClick={()=>setPage("recipes")}>
                <i className="ti ti-tag-off" style={{ fontSize:16, color:ACCENT, flexShrink:0 }}/>
                <div style={{ flex:1 }}>
                  <span style={{ fontSize:13, fontWeight:600, color:ACCENT }}>
                    {unpriced.length} {lang==="en" ? (unpriced.length===1?"dish has":"dishes have") : (unpriced.length===1?"plato sin":"platos sin")} {lang==="en"?"no sell price set":"precio de venta"}
                  </span>
                  <span style={{ fontSize:11, color:TEXT2, marginLeft:8 }}>
                    {lang==="en"?"Set prices to track your margins":"Agrega precios para ver tu margen"}
                  </span>
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:2, alignItems:"flex-end" }}>
                  {unpriced.slice(0,2).map(r => {
                    const c2 = calcRecipe(r, ingredients, recipes);
                    const sp = c2.cpp > 0 ? c2.cpp / 0.70 : null;
                    return sp ? (
                      <span key={r.id} style={{ fontSize:11, color:TEXT2 }}>
                        <b style={{ color:TEXT }}>{lang==="en"&&r.name_en?r.name_en:r.name}</b>
                        {" → "}
                        <b style={{ color:ACCENT }}>{fmt(sp,currency)}</b>
                        <span style={{ color:TEXT2, fontSize:9 }}> {lang==="en"?"suggested":"sugerido"}</span>
                      </span>
                    ) : null;
                  })}
                  {unpriced.length > 2 && <span style={{ fontSize:10, color:TEXT2 }}>+{unpriced.length-2} {lang==="en"?"more":"más"}</span>}
                </div>
                <i className="ti ti-chevron-right" style={{ fontSize:16, color:"#C7C7CC" }}/>
              </div>
            )}

            {/* Price rises that pushed dishes over their food cost target */}
            {premium && crossedDishes.size > 0 && (
              <div role="button" tabIndex={0} onKeyDown={e=>{ if(e.key==="Enter"||e.key===" ") setShowAlerts(true); }} style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"12px 16px", display:"flex", alignItems:"center", gap:12, cursor:"pointer" }} onClick={()=>setShowAlerts(true)}>
                <i className="ti ti-trending-up" aria-hidden="true" style={{ fontSize:18, color:FC_ERR, flexShrink:0 }}/>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:14, fontWeight:600, color:TEXT }}>
                    {lang==="en"
                      ? `Price rises pushed ${crossedDishes.size} dish${crossedDishes.size===1?"":"es"} over your food cost target`
                      : `Por subidas de precio, ${crossedDishes.size} plato${crossedDishes.size===1?"":"s"} pas${crossedDishes.size===1?"ó":"aron"} tu meta de food cost`}
                  </div>
                  <div style={{ fontSize:12, color:TEXT2, marginTop:2 }}>
                    {impact.filter(x=>x.crossed>0).slice(0,3).map(x=>x.ing.name).join(", ")}
                    {" · "}{lang==="en"?"See which dishes":"Ver qué platos"}
                  </div>
                </div>
                <i className="ti ti-chevron-right" aria-hidden="true" style={{ fontSize:16, color:"#C7C7CC" }}/>
              </div>
            )}

            {/* Food cost target alert banner */}
            {offTarget.length > 0 && (
              <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"12px 16px", display:"flex", alignItems:"center", gap:12, cursor:"pointer" }} onClick={()=>setPage("recipes")}>
                <i className="ti ti-percentage" style={{ fontSize:16, color:ACCENT, flexShrink:0 }}/>
                <div style={{ flex:1 }}>
                  <span style={{ fontSize:13, fontWeight:600, color:ACCENT }}>
                    {offTarget.length} {lang==="en" ? (offTarget.length===1?"dish exceeds":"dishes exceed") : (offTarget.length===1?"plato supera":"platos superan")} {lang==="en"?"food cost target":"el objetivo de costo"}
                  </span>
                  <span style={{ fontSize:11, color:TEXT2, marginLeft:8 }}>
                    {lang==="en"?"Adjust price or reduce ingredient cost":"Ajusta el precio o reduce el costo"}
                  </span>
                </div>
                <div style={{ display:"flex", flexDirection:"column", gap:2, alignItems:"flex-end" }}>
                  {offTarget.slice(0,2).map(r => {
                    const fc = (r.cpp / parseFloat(r.selling_price)) * 100;
                    const maxFc = r.target_margin ? (100 - r.target_margin) : 30;
                    return (
                      <span key={r.id} style={{ fontSize:11, color:TEXT2 }}>
                        <b style={{ color:TEXT }}>{lang==="en"&&r.name_en?r.name_en:r.name}</b>
                        <span style={{ color:ACCENT, marginLeft:4 }}>{fc.toFixed(1)}%</span>
                        <span style={{ color:TEXT2, fontSize:9 }}> vs {maxFc}% {lang==="en"?"target":"meta"}</span>
                      </span>
                    );
                  })}
                  {offTarget.length > 2 && <span style={{ fontSize:10, color:TEXT2 }}>+{offTarget.length-2} {lang==="en"?"more":"más"}</span>}
                </div>
                <i className="ti ti-chevron-right" style={{ fontSize:16, color:"#C7C7CC" }}/>
              </div>
            )}
          </div>
        );
      })()}

      {/* ── Hero card: top dish ── */}
      {topDish && (
        <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, overflow:"hidden" }}>
          <div style={{ padding:"14px 16px 12px", borderBottom:`1px solid ${BDR}`, background:SURF, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
            <i className="ti ti-award" aria-hidden="true" style={{ fontSize:18, color:ACCENT }}/>
            <span style={{ fontSize:16, fontWeight:600, color:TEXT }}>
              {lang==="en"?"Top performer":"Mejor plato"}
            </span>
            <span style={{ fontSize:13, color:TEXT2 }}>{lang==="en"?"Highest margin on the menu":"Mayor margen del menú"}</span>
          </div>
          <div style={{ padding:16, display:"flex", flexDirection: isMobile?"column":"row", gap:16, alignItems: isMobile?"stretch":"center" }}>
            {/* Dish name + stats */}
            <div style={{ flex:1, display:"flex", flexDirection:"column", gap:8 }}>
              <div style={{ fontSize:20, fontWeight:700, color:TEXT }}>{lang==="en"&&topDish.name_en?topDish.name_en:topDish.name}</div>
              <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
                <div style={{ background:SURF2, borderRadius:10, padding:"8px 14px", textAlign:"center", minWidth:96 }}>
                  <div style={{ fontSize:12, color:TEXT2, marginBottom:2 }}>{lang==="en"?"Cost/portion":"Costo/porción"}</div>
                  <div style={{ fontSize:17, fontWeight:700, color:TEXT }}>{fmt(topDish.cpp,currency)}</div>
                </div>
                <div style={{ background:SURF2, borderRadius:10, padding:"8px 14px", textAlign:"center", minWidth:96 }}>
                  <div style={{ fontSize:12, color:TEXT2, marginBottom:2 }}>{lang==="en"?"Sell price":"Precio venta"}</div>
                  <div style={{ fontSize:17, fontWeight:700, color:TEXT }}>{fmt(parseFloat(topDish.selling_price),currency)}</div>
                </div>
                <div style={{ background:SURF2, borderRadius:10, padding:"8px 14px", textAlign:"center", minWidth:96 }}>
                  <div style={{ fontSize:12, color:TEXT2, marginBottom:2 }}>{lang==="en"?"Profit":"Ganancia"}</div>
                  <div style={{ fontSize:17, fontWeight:700, color:FC_OK }}>{fmt(topDish.selling_price - topDish.cpp,currency)}</div>
                </div>
              </div>
            </div>
            {/* Food cost % gauge */}
            <div style={{ minWidth:180, display:"flex", flexDirection:"column", gap:8 }}>
              <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline" }}>
                <span style={{ fontSize:13, color:TEXT2 }}>{lang==="en"?"Food cost %":"% Costo alimento"}</span>
                <span style={{ fontSize:20, fontWeight:800, color:fcColor }}>{fcPct.toFixed(1)}%</span>
              </div>
              <div style={{ background:BDR, borderRadius:99, height:8, overflow:"hidden" }}>
                <div style={{ width:`${fcBarW}%`, height:"100%", background:fcColor, borderRadius:99, transition:"width 0.6s ease" }}/>
              </div>
              <div style={{ display:"flex", justifyContent:"space-between", fontSize:12, color:TEXT2 }}>
                <span>0%</span>
                <span style={{ color:FC_OK }}>{lang==="en"?"Target ≤30%":"Meta ≤30%"}</span>
                <span>100%</span>
              </div>
              <div style={{ ...g.badge(fcPct<=30?"ok":fcPct<=40?"warn":"err"), alignSelf:"flex-start", fontSize:11, padding:"4px 10px" }}>
                {fcPct<=30
                  ? (lang==="en"?"Excellent":"Excelente")
                  : fcPct<=40
                  ? (lang==="en"?"Acceptable":"Aceptable")
                  : (lang==="en"?"High cost":"Costo alto")}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Menu table ── */}
      <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, overflow:"hidden" }}>
        <div style={{ padding:"14px 16px 12px", borderBottom:`1px solid ${BDR}`, background:SURF, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
          <i className="ti ti-chef-hat" aria-hidden="true" style={{ fontSize:18, color:ACCENT }}/>
          <span style={{ fontSize:16, fontWeight:600, color:TEXT }}>
            {lang==="en"?"Menu by margin":"Menú por margen"}
          </span>
        </div>
        {isMobile ? (
          /* Mobile: stacked cards */
          <div style={{ display:"flex", flexDirection:"column" }}>
            {sorted.map((r, idx) => {
              const fc = r.selling_price > 0 ? (r.cpp / r.selling_price) * 100 : 0;
              return (
                <div key={r.id} style={{ padding:"12px 16px", borderBottom:`1px solid ${BDR}`, display:"flex", alignItems:"center", gap:12 }}>
                  <div style={{ width:26, height:26, borderRadius:"50%", background:SURF2, display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, fontWeight:600, color:TEXT2, flexShrink:0 }}>{idx+1}</div>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontSize:13, fontWeight:600, color:TEXT, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{lang==="en"&&r.name_en?r.name_en:r.name}</div>
                    <div style={{ display:"flex", gap:10, marginTop:4, flexWrap:"wrap" }}>
                      <span style={{ fontSize:12, color:TEXT2 }}>{lang==="en"?"Cost":"Costo"}: <b style={{ color:TEXT }}>{fmt(r.cpp,currency)}</b></span>
                      <span style={{ fontSize:12, color:TEXT2 }}>{lang==="en"?"Price":"Precio"}: <b style={{ color:TEXT }}>{fmt(parseFloat(r.selling_price),currency)}</b></span>
                      <span style={{ fontSize:12, color:TEXT2 }}>FC: <b style={{ color:fc<=30?FC_OK:fc<=40?FC_WARN:FC_ERR }}>{fc.toFixed(1)}%</b></span>
                    </div>
                  </div>
                  <span style={{ ...g.badge(mType(r.margin)), fontSize:11, padding:"4px 8px" }}>{r.margin.toFixed(0)}%</span>
                </div>
              );
            })}
          </div>
        ) : (
          /* Desktop: full table */
          <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
            <thead><tr>
              <th style={{ ...g.th, width:28 }}>#</th>
              <th style={g.th}>{lang==="en"?"Dish":"Plato"}</th>
              <th style={g.th}>{lang==="en"?"Cost/portion":"Costo/porción"}</th>
              <th style={g.th}>{lang==="en"?"Sell price":"Precio venta"}</th>
              <th style={g.th}>{lang==="en"?"Suggested":"Sugerido"}</th>
              <th style={g.th}>{lang==="en"?"Food cost %":"% Costo alim."}</th>
              <th style={g.th}>{lang==="en"?"Margin":"Margen"}</th>
            </tr></thead>
            <tbody>
              {sorted.map((r, idx) => {
                const hasSell = r.selling_price && parseFloat(r.selling_price) > 0;
                const fc = hasSell ? (r.cpp / parseFloat(r.selling_price)) * 100 : null;
                const sugTarget = r.target_margin ? (r.target_margin/100) : 0.70;
                const sugPrice  = r.cpp > 0 ? r.cpp / (1 - sugTarget) : null;
                const fcHigh    = fc !== null && fc > 35;
                const needsPrice = !hasSell;
                return (
                  <tr key={r.id} style={{background: needsPrice?"rgba(200,49,43,0.02)":"transparent"}} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background=needsPrice?"rgba(200,49,43,0.02)":"transparent"}>
                    <td style={{ ...g.td, color:TEXT2, width:28, textAlign:"center" }}>{idx+1}</td>
                    <td style={{ ...g.td, fontWeight:600 }}>
                      {lang==="en"&&r.name_en?r.name_en:r.name}
                      {needsPrice && <span style={{...g.badge("err"),marginLeft:6}}>{lang==="en"?"No price":"Sin precio"}</span>}
                    </td>
                    <td style={{ ...g.td, color:TEXT2 }}>{fmt(r.cpp,currency)}</td>
                    <td style={g.td}>
                      {hasSell
                        ? <span style={{fontWeight:600,color:fcHigh?FC_ERR:TEXT}}>{fmt(parseFloat(r.selling_price),currency)}</span>
                        : <span style={{color:TEXT2}}>—</span>}
                    </td>
                    <td style={g.td}>
                      {sugPrice !== null && (
                        <div>
                          <span style={{fontWeight:600,color:TEXT}}>{fmt(sugPrice,currency)}</span>
                          {fcHigh && <i className="ti ti-alert-triangle" title={lang==="en"?"Food cost above 35%":"Costo de alimento arriba de 35%"} aria-label={lang==="en"?"Food cost above 35%":"Costo de alimento arriba de 35%"} style={{fontSize:14,color:FC_ERR,marginLeft:4,verticalAlign:"-2px"}}/>}
                        </div>
                      )}
                    </td>
                    <td style={g.td}>
                      {fc !== null
                        ? <span style={{ fontSize:12, fontWeight:600, color:fc<=30?FC_OK:fc<=40?FC_WARN:FC_ERR }}>{fc.toFixed(1)}%</span>
                        : <span style={{color:TEXT2}}>—</span>}
                    </td>
                    <td style={g.td}><span style={g.badge(mType(r.margin))}>{r.margin.toFixed(1)}%</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* ── Price changes ── */}
      {priceUp.length > 0 && (
        <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, overflow:"hidden" }}>
          <div style={{ padding:"14px 16px 12px", borderBottom:`1px solid ${BDR}`, background:SURF, display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
            <i className="ti ti-trending-up" aria-hidden="true" style={{ fontSize:18, color:ACCENT }}/>
            <span style={{ fontSize:16, fontWeight:600, color:TEXT }}>
              {lang==="en"?"Recent price changes":"Cambios de precio recientes"}
            </span>
          </div>
          {isMobile ? (
            <div style={{ display:"flex", flexDirection:"column" }}>
              {ingredients.filter(i=>i.price!==i.prev_price).slice(0,6).map(ing => {
                const d = priceDiff(ing.price, ing.prev_price);
                return (
                  <div key={ing.id} style={{ padding:"11px 16px", borderBottom:`1px solid ${BDR}`, display:"flex", alignItems:"center", gap:12 }}>
                    <div style={{ flex:1, minWidth:0 }}>
                      <div style={{ fontSize:13, fontWeight:600, color:TEXT, whiteSpace:"nowrap", overflow:"hidden", textOverflow:"ellipsis" }}>{ing.name}</div>
                      <div style={{ fontSize:11, color:TEXT2, marginTop:2 }}><span style={{ textDecoration:"line-through" }}>{fmt(ing.prev_price,currency)}</span> → <b style={{ color:TEXT }}>{fmt(ing.price,currency)}</b></div>
                    </div>
                    <span style={g.pp(d.up,d.same)}>{d.up?"+":"-"}{d.pct}%</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12 }}>
              <thead><tr>
                <th style={g.th}>{lang==="en"?"Ingredient":"Ingrediente"}</th>
                <th style={g.th}>{lang==="en"?"Previous":"Anterior"}</th>
                <th style={g.th}>{lang==="en"?"Current":"Actual"}</th>
                <th style={g.th}>{lang==="en"?"Change":"Cambio"}</th>
              </tr></thead>
              <tbody>
                {ingredients.filter(i=>i.price!==i.prev_price).slice(0,6).map(ing => {
                  const d = priceDiff(ing.price, ing.prev_price);
                  return (
                    <tr key={ing.id} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                      <td style={g.td}>{ing.name}</td>
                      <td style={{ ...g.td, color:TEXT2 }}>{fmt(ing.prev_price,currency)}</td>
                      <td style={{ ...g.td, fontWeight:600 }}>{fmt(ing.price,currency)}</td>
                      <td style={g.td}><span style={g.pp(d.up,d.same)}>{d.up?"+":"-"}{d.pct}%</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

    </div>
  );
}

// ─── INGREDIENTS ─────────────────────────────────────────────────────────────
// Recorded prices of an ingredient, oldest first. Each history entry is a price ChefCost saw on
// that date (when the ingredient was edited or an invoice updated it); the current price is today's.
function priceHistoryPoints(ingredient) {
  let history = [];
  try { history = JSON.parse(ingredient.price_history || "[]"); } catch (e) { history = []; }
  if (!Array.isArray(history)) history = [];
  // An entry is a price change on h.date, from h.price to the next price. If it says where the change
  // came from (h.src: "inv" = an invoice, "edit" = edited by hand), that belongs to the NEXT point.
  const via = (h) => h && h.src ? { src: h.src, inv: h.inv ?? null, sup: h.sup || "", invDate: h.invDate || null, by: h.by || "" } : null;
  const pts = history.map((h, i) => ({ date: h.date || null, price: parseFloat(h.price) || 0, via: i > 0 ? via(history[i - 1]) : null })).filter(p => p.price > 0);
  const prevP = parseFloat(ingredient.prev_price) || 0, curP = parseFloat(ingredient.price) || 0;
  if (pts.length === 0 && prevP > 0 && prevP !== curP) pts.push({ date: null, price: prevP });
  if (curP > 0) pts.push({ date: new Date().toISOString().slice(0, 10), price: curP, current: true, via: via(history[history.length - 1]) });
  return pts;
}
const trendColor = (first, last) => last > first ? FC_ERR : last < first ? FC_OK : "#8E8E93"; // up is bad for cost

function PriceSparkline({ ingredient, onOpen, lang }) {
  const points = priceHistoryPoints(ingredient).map(p => p.price);
  if (points.length < 2) return <span style={{ fontSize: 12, color: "#AEAEB2" }} aria-label={lang === "en" ? "No price history" : "Sin historial de precio"}>—</span>;
  const W = 92, H = 28, padX = 4, padY = 4;
  const min = Math.min(...points), max = Math.max(...points), range = max - min || 1;
  const xs = points.map((_, i) => padX + (i / (points.length - 1)) * (W - padX * 2));
  const y = (p) => max === min ? H / 2 : H - padY - ((p - min) / range) * (H - padY * 2);
  const ys = points.map(y);
  const line = xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i].toFixed(1)}`).join(" ");
  const area = `${line} L${xs[xs.length - 1].toFixed(1)},${H} L${xs[0].toFixed(1)},${H} Z`;
  const color = trendColor(points[0], points[points.length - 1]);
  return (
    <button onClick={onOpen} aria-label={(lang === "en" ? "Price history: " : "Historial de precio: ") + ingredient.name}
      title={lang === "en" ? "See price history" : "Ver historial de precio"}
      style={{ background: "none", border: "none", padding: "4px 6px", margin: "-4px -6px", borderRadius: 8, cursor: "pointer", display: "block" }}
      onMouseEnter={e => e.currentTarget.style.background = SURF2} onMouseLeave={e => e.currentTarget.style.background = "none"}>
      <svg width={W} height={H} style={{ display: "block", overflow: "visible" }} aria-hidden="true">
        <path d={area} fill={color} opacity={0.10}/>
        <line x1={padX} x2={W - padX} y1={ys[0]} y2={ys[0]} stroke="#C7C7CC" strokeWidth={1} strokeDasharray="2 2"/>
        <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"/>
        <circle cx={xs[xs.length - 1]} cy={ys[ys.length - 1]} r={3.5} fill={color} stroke={SURF} strokeWidth={2}/>
      </svg>
    </button>
  );
}

function PriceHistoryModal({ ingredient, onClose }) {
  const { lang, currency, invoices, setPage, setOpenInvoiceId } = useApp();
  const en = lang === "en";
  const [hover, setHover] = useState(null);
  const [W, setW] = useState(560);            // drawn at the real width so text stays 12px on phones
  const boxRef = useRef(null);
  useEffect(() => {
    const el = boxRef.current; if (!el) return;
    const measure = () => setW(Math.max(260, Math.round(el.getBoundingClientRect().width)));
    measure();
    const ro = new ResizeObserver(measure); ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const pts = priceHistoryPoints(ingredient);
  const fmtDate = (d) => d ? new Date(d + "T00:00:00").toLocaleDateString(en ? "en-US" : "es-US", { day: "numeric", month: "short", year: "numeric" }) : (en ? "Earlier" : "Antes");
  const money = (n) => fmt(n, currency);
  const first = pts[0]?.price || 0, last = pts[pts.length - 1]?.price || 0;
  const color = trendColor(first, last);
  const chg = first > 0 ? ((last - first) / first) * 100 : 0;
  const hi = Math.max(...pts.map(p => p.price)), lo = Math.min(...pts.map(p => p.price));

  // Chart geometry (viewBox units; the SVG scales to the modal width).
  const H = W < 420 ? 190 : 220, L = 58, R = 14, T = 12, B = 28;
  const span = hi - lo || hi * 0.1 || 1;
  const step = (() => { const raw = span / 3, mag = Math.pow(10, Math.floor(Math.log10(raw))); return [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw); })();
  const yMin = Math.floor((lo - span * 0.1) / step) * step, yMax = Math.ceil((hi + span * 0.1) / step) * step;
  const ticks = []; for (let v = Math.max(0, yMin); v <= yMax + 1e-9; v += step) ticks.push(+v.toFixed(4));
  const yLo = ticks[0], yHi = ticks[ticks.length - 1];
  const yPos = (p) => T + (1 - (p - yLo) / (yHi - yLo || 1)) * (H - T - B);
  const times = pts.map(p => p.date ? new Date(p.date + "T00:00:00").getTime() : null);
  const known = times.filter(t => t != null);
  const useTime = known.length === pts.length && Math.max(...known) > Math.min(...known);
  const xPos = (i) => useTime
    ? L + ((times[i] - Math.min(...known)) / (Math.max(...known) - Math.min(...known))) * (W - L - R)
    : L + (pts.length === 1 ? 0.5 : i / (pts.length - 1)) * (W - L - R);
  const xs = pts.map((_, i) => xPos(i)), ys = pts.map(p => yPos(p.price));
  const line = xs.map((x, i) => `${i ? "L" : "M"}${x.toFixed(1)},${ys[i].toFixed(1)}`).join(" ");
  const area = `${line} L${xs[xs.length - 1].toFixed(1)},${H - B} L${xs[0].toFixed(1)},${H - B} Z`;
  // Date labels under the chart; a label too close to the next one is dropped so they never overlap.
  const xLabels = (pts.length <= 4 ? pts.map((_, i) => i) : [0, Math.floor((pts.length - 1) / 2), pts.length - 1])
    .filter((i, k, arr) => k === arr.length - 1 || xs[arr[k + 1]] - xs[i] >= 80);

  function onMove(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    let best = 0;
    xs.forEach((px, i) => { if (Math.abs(px - x) < Math.abs(xs[best] - x)) best = i; });
    setHover(best);
  }
  const hp = hover != null ? pts[hover] : null;
  const stat = (label, value, sub, subColor) => (
    <div style={{ flex: "1 1 100px", minWidth: 0 }}>
      <div style={{ fontSize: 12, color: TEXT2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{label}</div>
      <div style={{ fontSize: 20, fontWeight: 700, color: TEXT, lineHeight: 1.25 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: subColor || TEXT2, display: "flex", alignItems: "center", gap: 4 }}>{sub}</div>}
    </div>
  );
  // Table rows: one per price, with the dates it was in effect. A point's date is the day that price
  // was replaced, so a price STARTED on the previous point's date. Two points in a row with the same
  // price (e.g. the price saved when the ingredient was created) become one row.
  const rows = (() => {
    const out = [];
    pts.forEach((p, i) => {
      if (!p.current && i + 1 < pts.length && Math.abs(pts[i + 1].price - p.price) < 1e-9) return;
      const start = i > 0 ? pts[i - 1].date : null;
      const prev = out[out.length - 1];
      out.push({ ...p, start, end: p.current ? null : p.date,
        diff: prev && prev.price > 0 ? ((p.price - prev.price) / prev.price) * 100 : null });
    });
    return out.reverse();
  })();
  const periodLabel = (r) => r.current
    ? (r.start ? (en ? `Since ${fmtDate(r.start)} (current)` : `Desde ${fmtDate(r.start)} (actual)`) : (en ? "Current" : "Actual"))
    : r.start ? `${fmtDate(r.start)} – ${fmtDate(r.end)}`
    : r.end ? (en ? `Until ${fmtDate(r.end)}` : `Hasta ${fmtDate(r.end)}`) : (en ? "Earlier" : "Antes");

  return (
    <div style={g.modal} onClick={onClose}>
      <div style={{ ...g.mbox, maxWidth: 640 }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="phTitle">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div id="phTitle" style={{ fontSize: 17, fontWeight: 600, color: TEXT }}>{en ? "Price history" : "Historial de precio"}</div>
            <div style={{ fontSize: 13, color: TEXT2, marginTop: 2 }}>{[ingredient.name, ingredient.supplier, ingredient.unit_purchase && `${en ? "per" : "por"} ${ingredient.unit_purchase}`].filter(Boolean).join(" · ")}</div>
          </div>
          <button style={{ ...g.btnS, width: 36, minHeight: 36, padding: 0, justifyContent: "center" }} onClick={onClose} aria-label={en ? "Close" : "Cerrar"}><i className="ti ti-x" aria-hidden="true"/></button>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", gap: "12px 16px", padding: "14px 0", borderBottom: `1px solid ${BDR}` }}>
          {stat(en ? "Current price" : "Precio actual", money(last))}
          {stat(en ? `Since ${fmtDate(pts[0]?.date)}` : `Desde ${fmtDate(pts[0]?.date).toLowerCase()}`,
            `${chg > 0 ? "+" : ""}${chg.toFixed(1)}%`,
            <><i className={`ti ${chg > 0 ? "ti-trending-up" : chg < 0 ? "ti-trending-down" : "ti-minus"}`} aria-hidden="true"/>{chg > 0 ? (en ? "Went up" : "Subió") : chg < 0 ? (en ? "Went down" : "Bajó") : (en ? "No change" : "Sin cambio")} {money(Math.abs(last - first))}</>, color)}
          {stat(en ? "Highest" : "Más alto", money(hi))}
          {stat(en ? "Lowest" : "Más bajo", money(lo))}
        </div>

        <div ref={boxRef} style={{ position: "relative", marginTop: 12 }}>
          <svg width={W} height={H} style={{ display: "block", touchAction: "none" }}
            onMouseMove={onMove} onMouseLeave={() => setHover(null)} onPointerDown={onMove}
            role="img" aria-label={en ? `Price from ${money(first)} to ${money(last)}` : `Precio de ${money(first)} a ${money(last)}`}>
            {ticks.map(v => (
              <g key={v}>
                <line x1={L} x2={W - R} y1={yPos(v)} y2={yPos(v)} stroke="#EFEFF4" strokeWidth={1}/>
                <text x={L - 8} y={yPos(v) + 4} textAnchor="end" fontSize={12} fill={TEXT2}>{money(v)}</text>
              </g>
            ))}
            {xLabels.map(i => (
              <text key={i} x={xs[i]} y={H - 8} fontSize={12} fill={TEXT2}
                textAnchor={i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"}>{pts[i].current ? (en ? "Today" : "Hoy") : fmtDate(pts[i].date)}</text>
            ))}
            <path d={area} fill={color} opacity={0.08}/>
            <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round"/>
            {hover != null && <line x1={xs[hover]} x2={xs[hover]} y1={T} y2={H - B} stroke="#C7C7CC" strokeWidth={1}/>}
            {xs.map((x, i) => <circle key={i} cx={x} cy={ys[i]} r={hover === i ? 5.5 : 4} fill={color} stroke={SURF} strokeWidth={2}/>)}
          </svg>
          {hp && (
            <div style={{ position: "absolute", top: 0, left: `${(xs[hover] / W) * 100}%`, transform: `translateX(${xs[hover] / W > 0.7 ? "-100%" : xs[hover] / W < 0.3 ? "0" : "-50%"})`,
              background: SURF, border: `1px solid ${BDR}`, borderRadius: 8, padding: "6px 10px", fontSize: 12, color: TEXT, boxShadow: "0 2px 8px rgba(0,0,0,0.08)", pointerEvents: "none", whiteSpace: "nowrap" }}>
              <div style={{ color: TEXT2 }}>{hp.current ? (en ? "Today" : "Hoy") : fmtDate(hp.date)}</div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{money(hp.price)}</div>
            </div>
          )}
        </div>

        <div style={{ border: `1px solid ${BDR}`, borderRadius: 10, overflow: "hidden", marginTop: 12 }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr>
              <th style={{ ...g.th, background: "#F7F7FA" }}>{en ? "In effect" : "Vigente"}</th>
              <th style={{ ...g.th, background: "#F7F7FA", textAlign: "right" }}>{en ? "Price" : "Precio"}</th>
              <th style={{ ...g.th, background: "#F7F7FA", textAlign: "right" }}>{en ? "Change" : "Cambio"}</th>
            </tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td style={{ ...g.td, borderBottom: i === rows.length - 1 ? "none" : g.td.borderBottom }}>
                    <div>{periodLabel(r)}</div>
                    {r.via && (() => {
                      if (r.via.src === "edit") return <div style={{ fontSize: 12, color: TEXT2, marginTop: 2 }}><i className="ti ti-pencil" aria-hidden="true" style={{ marginRight: 4 }}/>{en ? "Edited by hand" : "Editado a mano"}{r.via.by ? (en ? ` by ${r.via.by}` : ` por ${r.via.by}`) : ""}</div>;
                      const inv = (invoices || []).find(x => x.id === r.via.inv);
                      const label = (en ? "Invoice" : "Factura") + (r.via.sup ? ` · ${r.via.sup}` : "") + (r.via.invDate ? ` · ${fmtDate(r.via.invDate)}` : "");
                      return inv
                        ? <button onClick={() => { setOpenInvoiceId(inv.id); setPage("invoices"); onClose(); }} style={{ background: "none", border: "none", padding: "4px 0", minHeight: 24, cursor: "pointer", color: "#0062CC", fontSize: 12, textAlign: "left", fontFamily: "inherit", display: "flex", alignItems: "center", gap: 4 }}>
                            <i className="ti ti-receipt" aria-hidden="true"/>{label}
                          </button>
                        : <div style={{ fontSize: 12, color: TEXT2, marginTop: 2 }}><i className="ti ti-receipt" aria-hidden="true" style={{ marginRight: 4 }}/>{label}{r.via.inv ? (en ? " (deleted)" : " (borrada)") : ""}</div>;
                    })()}
                  </td>
                  <td style={{ ...g.td, textAlign: "right", fontWeight: 600, borderBottom: i === rows.length - 1 ? "none" : g.td.borderBottom }}>{money(r.price)}</td>
                  <td style={{ ...g.td, textAlign: "right", borderBottom: i === rows.length - 1 ? "none" : g.td.borderBottom }}>
                    {r.diff == null || Math.abs(r.diff) < 0.05 ? <span style={{ color: TEXT2 }}>—</span> : <span style={g.pp(r.diff > 0, false)}>{r.diff > 0 ? "+" : "-"}{Math.abs(r.diff).toFixed(1)}%</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 12, color: TEXT2, marginTop: 8, lineHeight: 1.45 }}>
          {en ? "Prices ChefCost recorded each time the ingredient was edited or an invoice updated it. The last 12 changes are kept."
              : "Precios que ChefCost registró cada vez que se editó el ingrediente o una factura lo actualizó. Se guardan los últimos 12 cambios."}
        </div>
      </div>
    </div>
  );
}

function Ingredients() {
  const { ingredients, setIngredients, lang, currency, unitSystem, currentUser, viewOnly } = useApp();
  const isMobile = useIsMobile();
  const [search, setSrc] = useState("");
  const [fCat,   setFC]  = useState("all");
  const [fSup,   setFS]  = useState("all");
  const [edit,   setEd]  = useState(null);
  const [addNew, setAN]  = useState(false);
  const [showDups, setShowDups] = useState(false);
  const [dupGroups, setDupGroups] = useState([]);
  const [merging, setMerging] = useState(false);
  const [histIng, setHistIng] = useState(null);
  const suppliers = [...new Set(ingredients.map(i => i.supplier))];
  const filtered  = ingredients.filter(i =>
    (fCat==="all"||i.category===fCat) &&
    (fSup==="all"||i.supplier===fSup) &&
    i.name.toLowerCase().includes(search.toLowerCase())
  );
  const grouped = CAT_ING.map(c => ({ ...c, items: filtered.filter(i => i.category === c.id) })).filter(c => c.items.length > 0);

  // Similarity function using token overlap
  function similarity(a, b) {
    const normalize = s => s.toLowerCase().replace(/[^a-z0-9\s]/g, "").trim();
    const tokensA = new Set(normalize(a).split(/\s+/).filter(t => t.length > 2));
    const tokensB = new Set(normalize(b).split(/\s+/).filter(t => t.length > 2));
    if (tokensA.size === 0 || tokensB.size === 0) return 0;
    const intersection = [...tokensA].filter(t => tokensB.has(t)).length;
    const union = new Set([...tokensA, ...tokensB]).size;
    return intersection / union;
  }

  function detectDuplicates() {
    const groups = [];
    const used = new Set();
    for (let i = 0; i < ingredients.length; i++) {
      if (used.has(ingredients[i].id)) continue;
      const group = [ingredients[i]];
      for (let j = i + 1; j < ingredients.length; j++) {
        if (used.has(ingredients[j].id)) continue;
        if (similarity(ingredients[i].name, ingredients[j].name) >= 0.5) {
          group.push(ingredients[j]);
          used.add(ingredients[j].id);
        }
      }
      if (group.length > 1) {
        used.add(ingredients[i].id);
        groups.push(group.map(ing => ({ ...ing, keepName: false })));
      }
    }
    setDupGroups(groups.map(g => ({ items: g, keepId: g[0].id })));
    setShowDups(true);
  }

  async function mergeGroup(group) {
    const keeper = group.items.find(i => i.id === group.keepId);
    const others = group.items.filter(i => i.id !== group.keepId);
    if (!keeper) return;
    // Take most recent price
    const mostRecentPrice = group.items.reduce((best, i) => parseFloat(i.price) > parseFloat(best.price) ? i : best, keeper);
    // Update keeper with merged data
    const { error: updErr } = await supabase.from("ingredients").update({
      price: mostRecentPrice.price,
      prev_price: keeper.price,
    }).eq("id", keeper.id);
    if (updErr) { alert("Error fusionando: " + updErr.message); return; }
    // Delete duplicates
    for (const other of others) {
      await supabase.from("ingredients").delete().eq("id", other.id);
    }
    // Update local state
    setIngredients(prev => {
      const filtered = prev.filter(i => !others.find(o => o.id === i.id));
      return filtered.map(i => i.id === keeper.id ? { ...i, price: mostRecentPrice.price, prev_price: keeper.price } : i);
    });
    setDupGroups(prev => prev.filter(g => g.keepId !== group.keepId));
  }

  async function mergeAll() {
    setMerging(true);
    for (const group of dupGroups) {
      await mergeGroup(group);
    }
    setMerging(false);
    setShowDups(false);
  }

  async function save(u) {
    const rid = currentUser?.restaurant_id;
    const isExisting = ingredients.some(i=>i.id===u.id);
    const newPrice = parseFloat(u.price)||0;
    // Build price history: append new price if it changed
    let priceHistory = [];
    if (isExisting) {
      const existing = ingredients.find(i=>i.id===u.id);
      try { priceHistory = JSON.parse(existing?.price_history||"[]"); } catch(e) { priceHistory=[]; }
      if (!Array.isArray(priceHistory)) priceHistory = [];
      const lastEntry = priceHistory[priceHistory.length-1];
      const oldPrice = parseFloat(existing?.price)||0;
      if (oldPrice > 0 && oldPrice !== newPrice) {
        priceHistory = [...priceHistory, { date: new Date().toISOString().slice(0,10), price: oldPrice, src: "edit", by: currentUser?.name || "" }];
        if (priceHistory.length > 12) priceHistory = priceHistory.slice(-12); // keep last 12 entries
      }
    } else {
      if (newPrice > 0) priceHistory = [{ date: new Date().toISOString().slice(0,10), price: newPrice }];
    }
    const dens = parseFloat(u.density_g_ml);
    const clean = { ...u, restaurant_id: rid, price:newPrice, prev_price:parseFloat(u.prev_price)||0, pack_size:u.pack_size?parseFloat(u.pack_size):null, density_g_ml: dens>0?dens:null, price_history: JSON.stringify(priceHistory) };
    if (isExisting) {
      const { id, ...updateFields } = clean;
      const res = await saveIngredientRow("update", updateFields, id);
      if (res.error) { alert("Error guardando: "+res.error.message); return; }
      warnDensityNotSaved(res.dropped, updateFields, lang);
      const kept = res.dropped.includes("density_g_ml") ? { ...clean, density_g_ml:null } : clean;
      setIngredients(prev => prev.map(i => i.id===u.id ? kept : i));
    } else {
      const { id, ...insertFields } = clean;
      const res = await saveIngredientRow("insert", insertFields);
      if (res.error) { alert("Error guardando: "+res.error.message); return; }
      warnDensityNotSaved(res.dropped, insertFields, lang);
      setIngredients(prev => [...prev, res.data]);
    }
    setEd(null); setAN(false);
  }
  async function removeIngredient(id) {
    const { error } = await supabase.from("ingredients").delete().eq("id", id);
    if (error) { alert("Error eliminando: "+error.message); return; }
    setIngredients(p=>p.filter(i=>i.id!==id));
  }

  const du = defaultUnits(unitSystem);
  const blank = { name:"", category:"carnes", supplier:"", unit_purchase:du.unit_purchase, unit_use:du.unit_use, price:"", prev_price:"", pack_size:"" };

  return (
    <div style={{ padding:20, display:"flex", flexDirection:"column", gap:16 }}>
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))", gap:10 }}>
        {[
          { label:t("total",lang),          value:ingredients.length,                                       color:TEXT },
          { label:t("pricesRose",lang),value:ingredients.filter(i=>i.price>i.prev_price).length,       color:"#C42B1C" },
          { label:t("suppliers",lang),    value:[...new Set(ingredients.map(i=>i.supplier).filter(Boolean))].length,   color:TEXT },
        ].map((s,i) => (
          <div key={i} style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"14px 16px" }}>
            <div style={{ fontSize:13, color:TEXT2, marginBottom:4 }}>{s.label}</div>
            <div style={{ fontSize:20, fontWeight:700, color:s.color }}>{s.value}</div>
          </div>
        ))}
      </div>
      <div style={{ display:"flex", gap:10, flexWrap:"wrap" }}>
        <div style={{ position:"relative", flex:1, minWidth:160 }}>
          <i className="ti ti-search" style={{ position:"absolute", left:10, top:"50%", transform:"translateY(-50%)", color:TEXT2, fontSize:13 }}/>
          <input style={{ ...g.inp, paddingLeft:30 }} placeholder={t("search",lang)} value={search} onChange={e=>setSrc(e.target.value)}/>
        </div>
        <select style={g.sel} value={fCat} onChange={e=>setFC(e.target.value)}>
          <option value="all">{t("all",lang)}</option>
          {CAT_ING.map(c=><option key={c.id} value={c.id}>{lang==="en"?c.label_en:c.label}</option>)}
        </select>
        <select style={g.sel} value={fSup} onChange={e=>setFS(e.target.value)}>
          <option value="all">{t("allSuppliers",lang)}</option>
          {suppliers.map(s=><option key={s}>{s}</option>)}
        </select>
        {!viewOnly&&<button style={g.btnP} onClick={()=>setAN(true)}><i className="ti ti-plus"/>{t("add",lang)}</button>}
        {!viewOnly&&<button style={g.btnS} onClick={detectDuplicates}><i className="ti ti-copy" style={{color:FC_WARN}}/>{lang==="en"?"Detect duplicates":"Detectar duplicados"}</button>}
        <button style={g.btnS} onClick={()=>exportIngredients(ingredients,lang)}><i className="ti ti-file-spreadsheet" style={{color:FC_OK}}/>{lang==="en"?"Excel":"Excel"}</button>
      </div>

      {showDups&&<div style={{...g.card,padding:16,display:"flex",flexDirection:"column",gap:12}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div>
            <div style={{fontSize:13,fontWeight:700,color:"#9D5D00"}}><i className="ti ti-copy" style={{marginRight:6}}/>
              {dupGroups.length===0
                ? (lang==="en"?"No duplicates found":"Sin duplicados encontrados")
                : `${dupGroups.length} ${lang==="en"?"group(s) of possible duplicates found":"grupo(s) de posibles duplicados encontrados"}`}
            </div>
            {dupGroups.length>0&&<div style={{fontSize:11,color:TEXT2,marginTop:2}}>{lang==="en"?"Select which name to keep for each group, then merge":"Selecciona qué nombre conservar en cada grupo y fusiona"}</div>}
          </div>
          <div style={{display:"flex",gap:8}}>
            {dupGroups.length>0&&<button style={{...g.btnP,background:"#9D5D00"}} onClick={mergeAll} disabled={merging}>
              <i className="ti ti-git-merge"/>{merging?(lang==="en"?"Merging...":"Fusionando..."):(lang==="en"?"Merge all":"Fusionar todos")}
            </button>}
            <button style={g.btnS} onClick={()=>setShowDups(false)}><i className="ti ti-x"/></button>
          </div>
        </div>
        {dupGroups.map((group, gi)=>(
          <div key={gi} style={{background:SURF2,borderRadius:10,padding:12,border:"1px solid rgba(157,93,0,0.2)"}}>
            <div style={{fontSize:11,color:"#9D5D00",fontWeight:600,marginBottom:8}}>{lang==="en"?"Group":"Grupo"} {gi+1} — {lang==="en"?"select which to keep:":"selecciona cuál conservar:"}</div>
            <div style={{display:"flex",flexDirection:"column",gap:6}}>
              {group.items.map(ing=>(
                <div key={ing.id} style={{display:"flex",alignItems:"center",gap:10,padding:"8px 12px",borderRadius:8,background:group.keepId===ing.id?"rgba(200,49,43,0.06)":SURF,border:`1px solid ${group.keepId===ing.id?ACCENT:BDR}`,cursor:"pointer"}} onClick={()=>setDupGroups(prev=>prev.map((g,i)=>i===gi?{...g,keepId:ing.id}:g))}>
                  <div style={{width:16,height:16,borderRadius:"50%",border:`2px solid ${group.keepId===ing.id?ACCENT:BDR}`,background:group.keepId===ing.id?ACCENT:"transparent",flexShrink:0}}/>
                  <div style={{flex:1}}>
                    <div style={{fontSize:12,fontWeight:600}}>{ing.name}</div>
                    <div style={{fontSize:10,color:TEXT2}}>{ing.supplier} · {currency}{ing.price}/{ing.unit_use}</div>
                  </div>
                  {group.keepId===ing.id&&<span style={{fontSize:10,background:"rgba(200,49,43,0.10)",color:ACCENT,padding:"2px 8px",borderRadius:99,fontWeight:700}}>{lang==="en"?"KEEP":"CONSERVAR"}</span>}
                </div>
              ))}
            </div>
            <div style={{marginTop:8,fontSize:10,color:TEXT2}}>
              <i className="ti ti-info-circle" style={{marginRight:4}}/>
              {lang==="en"?"Most recent price will be kept.":"Se conservará el precio más reciente."}
            </div>
          </div>
        ))}
      </div>}

      {grouped.map(cat=>(
        <div key={cat.id} style={g.card}>
          <div style={g.catH(cat.color)}><span aria-hidden="true" style={{width:10,height:10,borderRadius:"50%",background:cat.color,flexShrink:0}}/>{lang==="en"?cat.label_en:cat.label}<span style={{fontSize:13,fontWeight:400,color:TEXT2}}>{cat.items.length}</span></div>
          {isMobile ? (
            <div>
              {cat.items.map((ing, idx) => {
                const d = priceDiff(ing.price, ing.prev_price);
                return (
                  <div key={ing.id} style={{position:"relative",display:"flex",alignItems:"center",gap:10,padding:"10px 12px 10px 16px",minHeight:56}}>
                    {idx>0&&<span aria-hidden="true" style={{position:"absolute",left:16,right:0,top:0,height:1,background:BDR}}/>}
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:15,color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{ing.name}</div>
                      <div style={{fontSize:12,color:TEXT2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{[ing.supplier, ing.unit_purchase && ing.unit_use ? `${ing.unit_purchase} → ${ing.unit_use}` : (ing.unit_purchase||ing.unit_use)].filter(Boolean).join(" · ")}</div>
                    </div>
                    {priceHistoryPoints(ing).length >= 2 ? (
                      <button onClick={()=>setHistIng(ing)} aria-label={(lang==="en"?"Price history: ":"Historial de precio: ")+ing.name}
                        style={{textAlign:"right",flexShrink:0,background:"none",border:"none",padding:"4px 6px",borderRadius:8,cursor:"pointer",display:"flex",alignItems:"center",gap:6}}>
                        <div>
                          <div style={{fontSize:15,fontWeight:600,color:TEXT}}>{fmt(ing.price,currency)}</div>
                          {!d.same && <span style={g.pp(d.up,d.same)}>{d.up?"+":"-"}{d.pct}%</span>}
                        </div>
                        <i className="ti ti-chart-line" aria-hidden="true" style={{fontSize:16,color:TEXT2}}/>
                      </button>
                    ) : (
                    <div style={{textAlign:"right",flexShrink:0}}>
                      <div style={{fontSize:15,fontWeight:600,color:TEXT}}>{fmt(ing.price,currency)}</div>
                      {!d.same && <span style={g.pp(d.up,d.same)}>{d.up?"+":"-"}{d.pct}%</span>}
                    </div>
                    )}
                    {!viewOnly&&<><button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>setEd(ing)} title={t("edit",lang)} aria-label={`${t("edit",lang)}: ${ing.name}`}><i className="ti ti-pencil" style={{fontSize:17}}/></button>
                    <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>{ if (window.confirm(lang==="en"?`Delete ${ing.name}? Recipes that use it will lose its cost.`:`¿Eliminar ${ing.name}? Las recetas que lo usan perderán su costo.`)) removeIngredient(ing.id); }} title={t("delete",lang)} aria-label={`${t("delete",lang)}: ${ing.name}`}><i className="ti ti-trash" style={{fontSize:17}}/></button></>}
                  </div>
                );
              })}
            </div>
          ) : (
          <div style={{ overflowX:"auto" }}>
            <table style={{ width:"100%", borderCollapse:"collapse", fontSize:12, tableLayout:"fixed", minWidth:860 }}>
              <colgroup><col/><col style={{width:"15%"}}/><col style={{width:86}}/><col style={{width:72}}/><col style={{width:86}}/><col style={{width:86}}/><col style={{width:84}}/><col style={{width:118}}/><col style={{width:100}}/></colgroup>
              <thead><tr>
                <th style={g.th}>{t("name",lang)}</th><th style={g.th}>{t("supplier",lang)}</th>
                <th style={g.th}>{t("unitPurchase",lang)}</th><th style={g.th}>{t("unitUse",lang)}</th>
                <th style={g.th}>{t("price",lang)}</th><th style={g.th}>{t("previous",lang)}</th><th style={g.th}>{t("variation",lang)}</th>
                <th style={{...g.th,minWidth:66}}>{lang==="en"?"Trend":"Tendencia"}</th>
                <th style={g.th}>{t("actions",lang)}</th>
              </tr></thead>
              <tbody>
                {cat.items.map(ing => {
                  const d  = priceDiff(ing.price, ing.prev_price);
                  return (
                    <tr key={ing.id} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                      <td style={{...g.td,fontWeight:500,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} title={ing.name}>{ing.name}</td>
                      <td style={{...g.td,color:TEXT2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}} title={ing.supplier}>{ing.supplier}</td>
                      <td style={g.td}><span style={g.badge("gray")}>{ing.unit_purchase}</span></td>
                      <td style={g.td}><span style={g.badge("gray")}>{ing.unit_use}</span></td>
                      <td style={{...g.td,fontWeight:600}}>{fmt(ing.price,currency)}</td>
                      <td style={{...g.td,color:TEXT2}}>{fmt(ing.prev_price,currency)}</td>
                      <td style={g.td}><span style={g.pp(d.up,d.same)}>{d.same?"—":<>{d.up?"+":"-"}{d.pct}%</>}</span></td>
                      <td style={{...g.td,paddingTop:4,paddingBottom:4}}><PriceSparkline ingredient={ing} lang={lang} onOpen={()=>setHistIng(ing)}/></td>
                      <td style={g.td}>
                        <div style={{display:"flex",gap:5}}>
                          {!viewOnly&&<><button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>setEd(ing)} title={t("edit",lang)} aria-label={`${t("edit",lang)}: ${ing.name}`}><i className="ti ti-pencil" style={{fontSize:17}}/></button>
                          <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>{ if (window.confirm(lang==="en"?`Delete ${ing.name}? Recipes that use it will lose its cost.`:`¿Eliminar ${ing.name}? Las recetas que lo usan perderán su costo.`)) removeIngredient(ing.id); }} title={t("delete",lang)} aria-label={`${t("delete",lang)}: ${ing.name}`}><i className="ti ti-trash" style={{fontSize:17}}/></button></>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </div>
      ))}

      {histIng && <PriceHistoryModal ingredient={histIng} onClose={()=>setHistIng(null)}/>}

      {(edit||addNew) && (
        <IngModal item={edit||blank} onSave={save} onClose={()=>{setEd(null);setAN(false);}} isNew={addNew} lang={lang}/>
      )}
    </div>
  );
}

function IngModal({ item, onSave, onClose, isNew, lang }) {
  const { currency, unitSystem } = useApp();
  const [f, setF] = useState({...item});
  const sf = (k,v) => setF(x=>({...x,[k]:v}));
  // "Weight of 1 cup" ↔ density_g_ml (grams per ml)
  const CUP_ML = UNIT_TO_BASE["cup"], OZ_G = UNIT_TO_BASE["oz"];
  const [cupU, setCupU] = useState(unitSystem==="metric" ? "g" : "oz");
  const [cupW, setCupW] = useState(() => {
    const d = parseFloat(item.density_g_ml);
    if (!(d > 0)) return "";
    const grams = d * CUP_ML;
    return unitSystem==="metric" ? String(+grams.toFixed(1)) : String(+(grams/OZ_G).toFixed(2));
  });
  const cupDensity = (() => { const w = parseFloat(cupW); return w > 0 ? (cupU==="g" ? w : w*OZ_G) / CUP_ML : null; })();
  const cpu = f.pack_size && parseFloat(f.pack_size)>0 && f.price
    ? (parseFloat(f.price)/parseFloat(f.pack_size)).toFixed(3) : null;
  // Warn when unit_purchase ≠ unit_use, units can't be auto-converted (different categories or not in table), and pack_size is missing
  const purchaseIsWeight = WEIGHT_UNITS.has(f.unit_purchase);
  const purchaseIsVolume = VOLUME_UNITS.has(f.unit_purchase);
  const useIsWeight      = WEIGHT_UNITS.has(f.unit_use);
  const useIsVolume      = VOLUME_UNITS.has(f.unit_use);
  const crossCategory    = (purchaseIsWeight && useIsVolume) || (purchaseIsVolume && useIsWeight);
  const bothCount        = !!COUNT_TO_CT[f.unit_purchase] && !!COUNT_TO_CT[f.unit_use];
  const noAutoConvert    = !bothCount && (!UNIT_TO_BASE[f.unit_purchase] || !UNIT_TO_BASE[f.unit_use] || crossCategory);
  const needsPackSize    = f.unit_purchase && f.unit_use && f.unit_purchase !== f.unit_use
    && noAutoConvert && !f.pack_size && !(crossCategory && cupDensity);
  return (
    <div style={g.modal}>
      <div style={g.mbox} onClick={e=>e.stopPropagation()}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span style={{fontSize:17,fontWeight:600}}>{isNew?t("newIngredient",lang):t("editIngredient",lang)}</span>
          <button style={g.btnS} onClick={onClose}><i className="ti ti-x"/></button>
        </div>
        <div style={{display:"flex",gap:10}}>
          <div style={{flex:2,display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("name",lang)}</label><input style={g.inp} value={f.name} onChange={e=>sf("name",e.target.value)}/></div>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("category",lang)}</label>
            <select style={{...g.sel,width:"100%"}} value={f.category} onChange={e=>sf("category",e.target.value)}>{CAT_ING.map(c=><option key={c.id} value={c.id}>{lang==="en"?c.label_en:c.label}</option>)}</select>
          </div>
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("supplier",lang)}</label><input style={g.inp} value={f.supplier} onChange={e=>sf("supplier",e.target.value)}/></div>
        <div style={{display:"flex",gap:10}}>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("currentPrice",lang)}</label><input style={g.inp} type="text" inputMode="decimal" value={f.price} onChange={e=>sf("price",e.target.value)}/></div>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("prevPrice",lang)}</label><input style={g.inp} type="text" inputMode="decimal" value={f.prev_price} onChange={e=>sf("prev_price",e.target.value)}/></div>
        </div>
        <div style={{display:"flex",gap:10}}>
          {["unit_purchase","unit_use"].map(k=>(
            <div key={k} style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
              <label style={g.lbl}>{k==="unit_purchase"?t("unitPurchase",lang):t("unitUse",lang)}</label>
              <select style={{...g.sel,width:"100%"}} value={f[k]} onChange={e=>sf(k,e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select>
            </div>
          ))}
        </div>
        <div style={{display:"flex",gap:10}}>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("unitsPerPack",lang)}</label><input style={g.inp} type="text" inputMode="decimal" placeholder={lang==="en"?"e.g: 169 fl oz":"ej: 169 fl oz"} value={f.pack_size||""} onChange={e=>sf("pack_size",e.target.value)}/></div>
        </div>
        {(purchaseIsWeight || purchaseIsVolume || useIsWeight || useIsVolume) && (
          <div style={{display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl} htmlFor="cupWeight">{lang==="en"?"Weight of 1 cup (optional)":"Peso de 1 taza (opcional)"}</label>
            <div style={{display:"flex",gap:8}}>
              <input id="cupWeight" style={{...g.inp,flex:1}} type="text" inputMode="decimal" placeholder={cupU==="g"?(lang==="en"?"e.g. flour 120":"ej: harina 120"):(lang==="en"?"e.g. flour 4.25":"ej: harina 4.25")} value={cupW} onChange={e=>setCupW(e.target.value)}/>
              <select style={{...g.sel,width:80}} value={cupU} onChange={e=>setCupU(e.target.value)} aria-label={lang==="en"?"Weight unit":"Unidad de peso"}><option value="g">g</option><option value="oz">oz</option></select>
            </div>
            <div style={{fontSize:11,color:TEXT2,lineHeight:1.4}}>{lang==="en"
              ? "Only if you use this ingredient both by weight and by volume (e.g. bought in lb, measured in cups). Water: 1 cup = 237 g / 8.3 oz."
              : "Solo si usas este ingrediente en peso y en volumen (ej. lo compras en lb y lo mides en tazas). Agua: 1 taza = 237 g / 8.3 oz."}</div>
          </div>
        )}
        {needsPackSize && <div style={{fontSize:11,color:FC_WARN,background:WARN_BG,border:`1px solid ${WARN_BDR}`,padding:"8px 12px",borderRadius:8,lineHeight:1.5}}>
          <i className="ti ti-alert-triangle" style={{marginRight:6}}/>
          {crossCategory
            ? (lang==="en"
                ? `"${f.unit_purchase}" is a ${purchaseIsVolume?"volume":"weight"} unit but "${f.unit_use}" is a ${useIsWeight?"weight":"volume"} unit — they can't be auto-converted. Enter the package contents above (e.g. 1 gal = 8 lb) so the cost per ${f.unit_use} is correct.`
                : `"${f.unit_purchase}" es una unidad de ${purchaseIsVolume?"volumen":"peso"} y "${f.unit_use}" es de ${useIsWeight?"peso":"volumen"} — no se convierten automáticamente. Ingresa el contenido del empaque arriba (ej: 1 gal = 8 lb) para que el costo por ${f.unit_use} sea correcto.`)
            : (lang==="en"
                ? `"${f.unit_purchase}" and "${f.unit_use}" can't be auto-converted. Enter the package contents above (e.g. 1 bag = 30 ct) so the cost per unit is correct.`
                : `"${f.unit_purchase}" y "${f.unit_use}" no se pueden convertir automáticamente. Ingresa el contenido del empaque arriba (ej: 1 bolsa = 30 ct) para que el costo por unidad sea correcto.`)}
        </div>}
        {cpu && <div style={{fontSize:11,color:ACCENT,background:"rgba(200,49,43,0.05)",padding:"8px 12px",borderRadius:8}}><i className="ti ti-calculator" style={{marginRight:6}}/>{t("costPerUnit",lang)}: <strong>{currency}{cpu}/{f.unit_use}</strong></div>}
        <div style={{display:"flex",gap:10}}>
          <button style={{...g.btnP,flex:1,justifyContent:"center"}} onClick={()=>onSave({...f, density_g_ml: cupDensity})}><i className="ti ti-check"/>{t("save",lang)}</button>
          <button style={g.btnS} onClick={onClose}>{t("cancel",lang)}</button>
        </div>
      </div>
    </div>
  );
}

// ─── RECIPES ─────────────────────────────────────────────────────────────────
// ─── EXCEL EXPORT ────────────────────────────────────────────────────────────
function exportExcel(rows, sheetName, filename) {
  // Dynamically load SheetJS from CDN (only once)
  function doExport(XLSX) {
    const ws = XLSX.utils.json_to_sheet(rows);
    // Auto column widths
    const cols = Object.keys(rows[0]||{}).map(k => ({ wch: Math.max(k.length, ...rows.map(r=>String(r[k]||"").length)) + 2 }));
    ws["!cols"] = cols;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, sheetName);
    XLSX.writeFile(wb, filename);
  }
  if (window.XLSX) { doExport(window.XLSX); return; }
  const script = document.createElement("script");
  script.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
  script.onload = () => doExport(window.XLSX);
  script.onerror = () => alert("Could not load Excel library. Check your connection.");
  document.head.appendChild(script);
}

function exportIngredients(ingredients, lang) {
  if (!ingredients.length) return;
  const rows = ingredients.map(ing => ({
    [lang==="en"?"Name":"Nombre"]:               ing.name,
    [lang==="en"?"Category":"Categoría"]:        ing.category,
    [lang==="en"?"Supplier":"Proveedor"]:        ing.supplier || "",
    [lang==="en"?"Purchase unit":"Unidad compra"]: ing.unit_purchase,
    [lang==="en"?"Use unit":"Unidad uso"]:       ing.unit_use,
    [lang==="en"?"Price":"Precio"]:              parseFloat(ing.price)||0,
    [lang==="en"?"Prev price":"Precio anterior"]: parseFloat(ing.prev_price)||0,
    [lang==="en"?"Pack size":"Tamaño paquete"]:  ing.pack_size || "",
  }));
  exportExcel(rows, lang==="en"?"Ingredients":"Ingredientes", `ChefCost_Ingredients_${new Date().toISOString().slice(0,10)}.xlsx`);
}

function exportRecipes(recipes, ingredients, lang) {
  if (!recipes.length) return;
  const rows = recipes.map(r => {
    const c = calcRecipe(r, ingredients, recipes);
    const sell = r.selling_price ? parseFloat(r.selling_price) : null;
    const hasSell = sell && sell > 0;
    const fc = hasSell ? (c.cpp / sell) * 100 : null;
    const sugTarget = r.target_margin ? r.target_margin/100 : 0.70;
    const sugP = c.cpp > 0 ? c.cpp / (1 - sugTarget) : null;
    const margin = hasSell ? ((sell - c.cpp)/sell)*100 : null;
    return {
      [lang==="en"?"Name":"Nombre"]:                   lang==="en"&&r.name_en ? r.name_en : r.name,
      [lang==="en"?"Type":"Tipo"]:                      r.recipe_type==="prep"?(lang==="en"?"Prep":"Prep"):(lang==="en"?"Dish":"Platillo"),
      [lang==="en"?"Category":"Categoría"]:             r.category || "",
      [lang==="en"?"Portions":"Porciones"]:             parseFloat(r.portions)||1,
      [lang==="en"?"Portion size":"Tamaño porción"]:   r.portion_size ? `${r.portion_size} ${r.portion_unit||""}` : "",
      [lang==="en"?"Waste %":"Merma %"]:               parseFloat(r.waste_pct)||0,
      [lang==="en"?"Total cost":"Costo total"]:         parseFloat(c.total.toFixed(4)),
      [lang==="en"?"Cost/portion":"Costo/porción"]:     parseFloat(c.cpp.toFixed(4)),
      [lang==="en"?"Sell price":"Precio venta"]:        hasSell ? parseFloat(sell.toFixed(2)) : "",
      [lang==="en"?"Food cost %":"Food cost %"]:        fc !== null ? parseFloat(fc.toFixed(1)) : "",
      [lang==="en"?"Suggested price":"Precio sugerido"]: sugP ? parseFloat(sugP.toFixed(2)) : "",
      [lang==="en"?"Gross margin %":"Margen bruto %"]:  margin !== null ? parseFloat(margin.toFixed(1)) : "",
      [lang==="en"?"Target margin %":"Margen objetivo %"]: r.target_margin ? parseFloat(r.target_margin) : 70,
      [lang==="en"?"Ingredients count":"Cant. ingredientes"]: (r.ingredients||[]).length,
    };
  });
  exportExcel(rows, lang==="en"?"Recipes":"Recetas", `ChefCost_Recipes_${new Date().toISOString().slice(0,10)}.xlsx`);
}

// A copy of the recipe made f times bigger (or smaller). Only for printing: nothing is saved.
// Ingredient amounts, portions and total yield scale; cost per portion stays the same.
function roundScaled(n) {
  if (!isFinite(n)) return n;
  return n >= 100 ? Math.round(n) : n >= 10 ? Math.round(n * 10) / 10 : Math.round(n * 100) / 100;
}
function scaleRecipe(recipe, f) {
  if (!f || f === 1) return recipe;
  const num = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };
  return {
    ...recipe,
    __scale: f,
    __basePortions: recipe.portions,
    __baseYield: recipe.total_yield,
    portions: num(recipe.portions) !== null ? roundScaled(num(recipe.portions) * f) : recipe.portions,
    total_yield: num(recipe.total_yield) !== null ? roundScaled(num(recipe.total_yield) * f) : recipe.total_yield,
    ingredients: (recipe.ingredients || []).map(ri => {
      const q = num(ri.qty);
      return q === null ? ri : { ...ri, qty: roundScaled(q * f) };
    }),
  };
}

function askAndPrintRecipe(recipe, ingredients, lang, allRecipes=[], currency="$") {
  // Remove any existing modal
  const existing = document.getElementById("__recipe_print_modal");
  if (existing) existing.remove();

  const overlay = document.createElement("div");
  overlay.id = "__recipe_print_modal";
  overlay.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:99998;display:flex;align-items:center;justify-content:center;padding:20px;backdrop-filter:blur(4px);";

  const isEs = lang !== "en";
  // Scale by portions, or by total yield for a sub-recipe that has one.
  const byYield = (recipe.recipe_type === "prep") && parseFloat(recipe.total_yield) > 0;
  const baseAmount = byYield ? parseFloat(recipe.total_yield) : (parseFloat(recipe.portions) || 1);
  const yieldUnit = recipe.yield_unit ? translateUnit(recipe.yield_unit, lang) : "";
  const scaleUnitLabel = byYield ? (isEs ? `Rendimiento (${yieldUnit})` : `Yield (${yieldUnit})`) : (isEs ? "Porciones" : "Portions");
  const baseTotal = calcRecipe(recipe, ingredients, allRecipes).total;
  let factor = 1;
  const box = document.createElement("div");
  box.style.cssText = "background:#fff;border-radius:18px;padding:28px 28px 24px;max-width:360px;width:100%;font-family:'Inter',system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,0.25);";
  box.innerHTML = `
    <div style="font-size:15px;font-weight:800;color:#1c1c1e;margin-bottom:6px;">${isEs?"Descargar ficha":"Download recipe card"}</div>
    <div style="font-size:12.5px;color:#8e8e93;margin-bottom:16px;line-height:1.5;">${isEs?"Elige cuánto vas a preparar y si quieres incluir los costos.":"Choose how much you will make and whether to include costs."}
    </div>
    <div style="font-size:12px;font-weight:700;color:#1c1c1e;margin-bottom:8px;">${isEs?"Cantidad a preparar":"Batch size"}</div>
    <div id="__rpm_chips" role="group" aria-label="${isEs?"Multiplicar receta":"Multiply recipe"}" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
      ${[0.5,1,2,3,4].map(f=>`<button type="button" data-f="${f}" aria-pressed="${f===1}" style="min-width:44px;min-height:36px;border-radius:999px;border:1px solid #d1d1d6;background:${f===1?"#1c1c1e":"#fff"};color:${f===1?"#fff":"#1c1c1e"};font-size:13px;font-weight:600;cursor:pointer;font-family:inherit;">${f===0.5?"½":f}×</button>`).join("")}
    </div>
    <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;color:#3a3a3c;margin-bottom:6px;">
      <span>${scaleUnitLabel}</span>
      <input id="__rpm_target" type="number" min="0" step="any" inputmode="decimal" value="${baseAmount}" style="width:90px;padding:7px 9px;border:1px solid #d1d1d6;border-radius:8px;font-size:13px;font-family:inherit;"/>
    </label>
    <div id="__rpm_summary" aria-live="polite" style="font-size:12px;color:#8e8e93;margin-bottom:18px;line-height:1.4;"></div>
    <div style="display:flex;flex-direction:column;gap:9px;">
      <button id="__rpm_with" style="background:#1c1c1e;color:#fff;border:none;border-radius:10px;padding:13px 16px;font-size:13px;font-weight:700;cursor:pointer;display:flex;align-items:center;gap:9px;font-family:inherit;">
        <div style="text-align:left;">
          <div>${isEs?"Con costos":"With costs"}</div>
          <div style="font-size:10.5px;font-weight:400;opacity:0.5;">${isEs?"Incluye precios, food cost y margen":"Includes pricing, food cost & margin"}</div>
        </div>
      </button>
      <button id="__rpm_without" style="background:#f5f5f7;color:#1c1c1e;border:none;border-radius:10px;padding:13px 16px;font-size:13px;font-weight:700;cursor:pointer;display:flex;align-items:center;gap:9px;font-family:inherit;">
        <div style="text-align:left;">
          <div>${isEs?"Sin costos":"Without costs"}</div>
          <div style="font-size:10.5px;font-weight:400;color:#8e8e93;">${isEs?"Solo ingredientes y preparación":"Ingredients & preparation only"}</div>
        </div>
      </button>
      <button id="__rpm_cancel" style="background:none;border:none;color:#8e8e93;font-size:12px;cursor:pointer;padding:6px;font-family:inherit;font-weight:500;">${isEs?"Cancelar":"Cancel"}</button>
    </div>
  `;

  overlay.appendChild(box);
  document.body.appendChild(overlay);

  overlay.addEventListener("click", e => { if (e.target === overlay) overlay.remove(); });
  document.getElementById("__rpm_cancel").onclick = () => overlay.remove();
  const target = document.getElementById("__rpm_target");
  const summary = document.getElementById("__rpm_summary");
  const chips = [...document.querySelectorAll("#__rpm_chips button")];
  const paint = () => {
    chips.forEach(b => { const on = Math.abs(parseFloat(b.dataset.f) - factor) < 1e-9;
      b.setAttribute("aria-pressed", on); b.style.background = on ? "#1c1c1e" : "#fff"; b.style.color = on ? "#fff" : "#1c1c1e"; });
    const amount = roundScaled(baseAmount * factor);
    const what = byYield ? `${amount} ${yieldUnit}` : `${amount} ${isEs ? (amount === 1 ? "porción" : "porciones") : (amount === 1 ? "portion" : "portions")}`;
    summary.textContent = factor === 1
      ? (isEs ? `Receta original: ${what} · costo total ${currency}${baseTotal.toFixed(2)}` : `Original recipe: ${what} · total cost ${currency}${baseTotal.toFixed(2)}`)
      : (isEs ? `Receta × ${roundScaled(factor)}: ${what} · costo total ${currency}${(baseTotal * factor).toFixed(2)}` : `Recipe × ${roundScaled(factor)}: ${what} · total cost ${currency}${(baseTotal * factor).toFixed(2)}`);
  };
  chips.forEach(b => b.onclick = () => { factor = parseFloat(b.dataset.f); target.value = roundScaled(baseAmount * factor); paint(); });
  target.oninput = () => { const n = parseFloat(target.value); if (n > 0) { factor = n / baseAmount; paint(); } };
  paint();
  document.getElementById("__rpm_with").onclick = () => { overlay.remove(); printRecipe(scaleRecipe(recipe, factor), ingredients, lang, allRecipes, currency, true); };
  document.getElementById("__rpm_without").onclick = () => { overlay.remove(); printRecipe(scaleRecipe(recipe, factor), ingredients, lang, allRecipes, currency, false); };
}

function printRecipe(recipe, ingredients, lang, allRecipes=[], currency="$", showCosts=true) {
  const recName = (lang==="en" && recipe.name_en) ? recipe.name_en : recipe.name;
  const T = lang==="en" ? {
    subtitle:"CHEFCOST · RECIPE CARD", portions:"Portions", portionSize:"Portion size", prep:"Prep",
    cook:"Cook", shelf:"Shelf life", allergens:"Allergens", ingredientsT:"Ingredients", noIng:"No ingredients",
    prepT:"Preparation", noSteps:"No steps registered yet.", yes:"Yes", no:"No", generated:"Generated with ChefCost",
    costTitle:"Cost Summary", costPer:"Cost / portion", sellPrice:"Sell price", foodCost:"Food cost %",
    sugPrice:"Suggested price", margin:"Gross margin", noPrice:"No price set", targetMargin:"Target margin",
  } : {
    subtitle:"CHEFCOST · FICHA DE RECETA", portions:"Porciones", portionSize:"Tamaño/porción", prep:"Prep",
    cook:"Cocción", shelf:"Vida útil", allergens:"Alérgenos", ingredientsT:"Ingredientes", noIng:"Sin ingredientes",
    prepT:"Preparación", noSteps:"Sin pasos registrados todavía.", yes:"Sí", no:"No", generated:"Generado con ChefCost",
    costTitle:"Resumen de Costos", costPer:"Costo / porción", sellPrice:"Precio de venta", foodCost:"Food cost %",
    sugPrice:"Precio sugerido", margin:"Margen bruto", noPrice:"Sin precio asignado", targetMargin:"Margen objetivo",
  };
  // Cost calculations
  const c = calcRecipe(recipe, ingredients, allRecipes);
  const cpp = c.cpp;
  const sellP = recipe.selling_price ? parseFloat(recipe.selling_price) : null;
  const hasSell = sellP && sellP > 0;
  const fcPct = hasSell ? (cpp / sellP) * 100 : null;
  const sugTarget = recipe.target_margin ? (recipe.target_margin / 100) : 0.70;
  const sugP = cpp > 0 ? cpp / (1 - sugTarget) : null;
  const grossMargin = hasSell ? ((sellP - cpp) / sellP) * 100 : null;
  const ingQtyHeader = lang==="en" ? "Qty / Unit" : "Cant. / Unidad";
  const ingNameHeader = lang==="en" ? "Ingredient" : "Ingrediente";
  const ingRows = recipe.ingredients.map(ri => {
    let displayName;
    if (ri.type === "prep" && ri.prep_id) {
      const prepRec = allRecipes.find(r => r.id === ri.prep_id);
      displayName = prepRec ? ((lang==="en" && prepRec.name_en) ? prepRec.name_en : prepRec.name) : (lang==="en"?"Prep recipe":"Prep recipe");
    } else {
      const i = ingredients.find(x => x.id === ri.ing_id);
      displayName = i ? i.name : (lang==="en"?"Ingredient":"Ingrediente");
    }
    return `<tr><td class="ing-qty-cell">${ri.qty} ${ri.unit}</td><td class="ing-name-cell">${displayName}</td></tr>`;
  }).join("");
  const ingTableHtml = recipe.ingredients.length > 0
    ? `<table class="ing-table"><thead><tr><th>${ingQtyHeader}</th><th>${ingNameHeader}</th></tr></thead><tbody>${ingRows}</tbody></table>`
    : `<p class='empty-note'>${T.noIng}</p>`;

  const stageMeta = lang==="en" ? {
    prep:    { label: "Preparation", icon: "🔪" },
    coccion: { label: "Cooking",     icon: "🔥" },
    montaje: { label: "Assembly",    icon: "🍽️" },
  } : {
    prep:    { label: "Preparación", icon: "🔪" },
    coccion: { label: "Cocción",     icon: "🔥" },
    montaje: { label: "Montaje",     icon: "🍽️" },
  };
  const stepsHtml = ["prep", "coccion", "montaje"].map(stageId => {
    const steps = (recipe.steps || []).filter(s => s.stage === stageId);
    if (steps.length === 0) return "";
    const items = steps.map((s) => {
      const stepText = (lang==="en" && s.text_en) ? s.text_en : (s.text || (lang==="en" ? "(no description)" : "(sin descripción)"));
      return `<li>${stepText}${s.time ? ` <span class="step-time">${s.time} min</span>` : ""}</li>`;
    }).join("");
    return `<div class="stage-block"><div class="stage-title">${stageMeta[stageId].icon} ${stageMeta[stageId].label}</div><ol>${items}</ol></div>`;
  }).join("");

  const ALLERGEN_LIST = lang==="en" ? [
    {id:"gluten",label:"Gluten"},{id:"lacteos",label:"Dairy"},{id:"huevo",label:"Egg"},
    {id:"frutos_secos",label:"Tree nuts"},{id:"cacahuate",label:"Peanut"},{id:"soya",label:"Soy"},
    {id:"mariscos",label:"Shellfish"},{id:"pescado",label:"Fish"},{id:"sesamo",label:"Sesame"}
  ] : [
    {id:"gluten",label:"Gluten"},{id:"lacteos",label:"Lácteos"},{id:"huevo",label:"Huevo"},
    {id:"frutos_secos",label:"Fr. secos"},{id:"cacahuate",label:"Cacahuate"},{id:"soya",label:"Soya"},
    {id:"mariscos",label:"Mariscos"},{id:"pescado",label:"Pescado"},{id:"sesamo",label:"Sésamo"}
  ];
  const recipeAllergens = recipe.allergens || [];
  const ALLERGEN_ICONS = { gluten:"🌾", lacteos:"🥛", huevo:"🥚", frutos_secos:"🌰", cacahuate:"🥜", soya:"🫘", mariscos:"🦐", pescado:"🐟", sesamo:"🌿" };
  const allergenCellsHtml = ALLERGEN_LIST.map(a => {
    const has = recipeAllergens.includes(a.id);
    return `<div class="allergen-cell ${has?'has':''}"><span class="allergen-icon">${ALLERGEN_ICONS[a.id]||"●"}</span><div class="allergen-name">${a.label}</div><div class="allergen-value">${has?T.yes:T.no}</div></div>`;
  }).join("");

  const fcClass = fcPct !== null ? (fcPct > 35 ? "cost-err" : "cost-ok") : "";
  const gmClass = grossMargin !== null ? (grossMargin >= 65 ? "cost-ok" : grossMargin >= 45 ? "cost-warn" : "cost-err") : "";
  const dateStr = new Date().toLocaleDateString(lang==="en"?"en-US":"es-MX", {year:"numeric",month:"long",day:"numeric"});

  const bodyHtml = `
    <div class="cc-header">
      <div class="cc-logo-mark">CC</div>
      <div class="cc-header-text">
        <div class="cc-brand">${T.subtitle}</div>
        <div class="cc-title">${recName}</div>
      </div>
      <div class="cc-header-meta">
        <span class="cc-header-tag">${lang==="en"?"Recipe Card":"Ficha Técnica"}</span>
        <span class="cc-header-tag">${recipe.portions} ${T.portions}</span>
        ${recipe.__scale ? `<span class="cc-header-tag">${lang==="en"?"Recipe":"Receta"} × ${roundScaled(recipe.__scale)}</span>` : ""}
      </div>
    </div>

    <div class="info-strip">
      <div class="info-cell"><div class="info-label">${T.portionSize}</div><div class="info-value">${recipe.portion_size?`${recipe.portion_size} ${recipe.portion_unit}`:"—"}</div></div>
      <div class="info-cell"><div class="info-label">${T.prep}</div><div class="info-value">${recipe.prep_time || "—"}</div></div>
      <div class="info-cell"><div class="info-label">${T.cook}</div><div class="info-value">${recipe.cook_time || "—"}</div></div>
      <div class="info-cell"><div class="info-label">${T.shelf}</div><div class="info-value">${recipe.shelf_life || "—"}</div></div>
      ${showCosts ? `<div class="info-cell"><div class="info-label">${T.costPer}</div><div class="info-value" style="color:#C8312B">${cpp > 0 ? `${currency}${cpp.toFixed(2)}` : "—"}</div></div>` : ""}
    </div>

    <div class="section-title">${T.allergens}</div>
    <div class="allergen-grid">${allergenCellsHtml}</div>

    <div class="section-title">${T.ingredientsT}</div>
    ${ingTableHtml}

    <div class="section-title">${T.prepT}</div>
    <div class="prep-section">
      ${stepsHtml || `<p class='empty-note'>${T.noSteps}</p>`}
    </div>

    ${showCosts ? `
    <div class="section-title">${T.costTitle}</div>
    <div class="cost-grid">
      <div class="cost-cell primary">
        <div class="cost-label">${T.costPer}</div>
        <div class="cost-value">${cpp > 0 ? `${currency}${cpp.toFixed(2)}` : "—"}</div>
        <div class="cost-sub">${c.packCpp > 0
          ? (lang==="en" ? `food ${currency}${(cpp - c.packCpp).toFixed(2)} + packaging ${currency}${c.packCpp.toFixed(2)}` : `comida ${currency}${(cpp - c.packCpp).toFixed(2)} + empaque ${currency}${c.packCpp.toFixed(2)}`)
          : (lang==="en"?"per portion":"por porción")}</div>
      </div>
      <div class="cost-cell accent-bg">
        <div class="cost-label">${T.sugPrice} <span class="cost-badge">${recipe.target_margin ? `${Math.round(100 - recipe.target_margin)}% FC` : "30% FC"}</span></div>
        <div class="cost-value">${sugP ? `${currency}${sugP.toFixed(2)}` : "—"}</div>
        <div class="cost-sub">${lang==="en"?"recommended price":"precio recomendado"}</div>
      </div>
      <div class="cost-cell">
        <div class="cost-label">${T.sellPrice}</div>
        <div class="cost-value">${hasSell ? `${currency}${sellP.toFixed(2)}` : `<span class='cost-warn-text'>${T.noPrice}</span>`}</div>
        <div class="cost-sub">${lang==="en"?"set price":"precio asignado"}</div>
      </div>
      <div class="cost-cell">
        <div class="cost-label">${T.foodCost}</div>
        <div class="cost-value ${fcClass}">${fcPct !== null ? `${fcPct.toFixed(1)}%` : "—"}</div>
        <div class="cost-sub">${lang==="en"?"food cost %":"% food cost"}</div>
      </div>
      <div class="cost-cell">
        <div class="cost-label">${T.margin}</div>
        <div class="cost-value ${gmClass}">${grossMargin !== null ? `${grossMargin.toFixed(1)}%` : "—"}</div>
        <div class="cost-sub">${lang==="en"?"gross margin":"margen bruto"}</div>
      </div>
      ${recipe.__scale ? `<div class="cost-cell">
        <div class="cost-label">${lang==="en"?"Batch cost":"Costo de la tanda"}</div>
        <div class="cost-value">${c.total > 0 ? `${currency}${c.total.toFixed(2)}` : "—"}</div>
        <div class="cost-sub">${lang==="en"?`recipe × ${roundScaled(recipe.__scale)}`:`receta × ${roundScaled(recipe.__scale)}`}</div>
      </div>` : `<div class="cost-cell">
        <div class="cost-label">${T.targetMargin}</div>
        <div class="cost-value">${recipe.target_margin ? `${recipe.target_margin}%` : "70%"}</div>
        <div class="cost-sub">${lang==="en"?"target":"objetivo"}</div>
      </div>`}
    </div>` : ""}

    <div class="cc-footer">
      <div class="cc-footer-brand">CHEFCOST</div>
      <div class="cc-footer-date">${dateStr}</div>
      <div class="cc-footer-tag">${lang==="en"?"Food Cost Manager":"Gestión de Costos"}</div>
    </div>
  `;

  const old = document.getElementById("__recipe_print_container");
  if (old) old.remove();
  let styleTag = document.getElementById("__recipe_print_style");
  if (styleTag) styleTag.remove();

  styleTag = document.createElement("style");
  styleTag.id = "__recipe_print_style";
  styleTag.innerHTML = `
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap');
    * { box-sizing: border-box; margin:0; padding:0; }
    #__recipe_print_container {
      font-family: 'Inter', system-ui, sans-serif;
      color: #1c1c1e;
      background: #fff;
    }

    /* ── HEADER ── */
    #__recipe_print_container .cc-header {
      background: #1c1c1e;
      border-radius: 16px;
      padding: 28px 32px;
      margin-bottom: 24px;
      display: flex;
      align-items: center;
      gap: 20px;
    }
    #__recipe_print_container .cc-logo-mark {
      width: 56px; height: 56px;
      border-radius: 14px;
      background: #C8312B;
      color: #fff;
      display: flex; align-items: center; justify-content: center;
      font-size: 20px; font-weight: 900; flex-shrink: 0; letter-spacing: 0.5px;
    }
    #__recipe_print_container .cc-header-text { flex: 1; }
    #__recipe_print_container .cc-brand {
      font-size: 10px; color: rgba(255,255,255,0.45);
      font-weight: 600; letter-spacing: 2px; text-transform: uppercase; margin-bottom: 5px;
    }
    #__recipe_print_container .cc-title {
      font-size: 26px; font-weight: 900; color: #fff; line-height: 1.1;
    }
    #__recipe_print_container .cc-header-meta {
      display: flex; flex-direction: column; gap: 4px; align-items: flex-end;
    }
    #__recipe_print_container .cc-header-tag {
      background: rgba(255,255,255,0.08);
      border: 1px solid rgba(255,255,255,0.12);
      border-radius: 6px; padding: 4px 10px;
      font-size: 10px; font-weight: 600; color: rgba(255,255,255,0.55);
      letter-spacing: 0.5px; text-transform: uppercase;
    }

    /* ── META STRIP ── */
    #__recipe_print_container .info-strip {
      display: grid; grid-template-columns: repeat(5,1fr);
      gap: 8px; margin-bottom: 24px;
    }
    #__recipe_print_container .info-cell {
      background: #f5f5f7; border-radius: 12px; padding: 12px 14px;
    }
    #__recipe_print_container .info-label {
      font-size: 9px; color: #8e8e93; font-weight: 600;
      letter-spacing: 0.6px; text-transform: uppercase; margin-bottom: 5px;
    }
    #__recipe_print_container .info-value {
      font-size: 15px; font-weight: 700; color: #1c1c1e;
    }

    /* ── SECTION HEADING ── */
    #__recipe_print_container .section-title {
      font-size: 11px; font-weight: 700; letter-spacing: 1px;
      text-transform: uppercase; color: #8e8e93;
      margin: 24px 0 10px 0;
      display: flex; align-items: center; gap: 8px;
    }
    #__recipe_print_container .section-title::after {
      content: ''; flex: 1; height: 1px; background: #e5e5ea;
    }

    /* ── ALLERGENS ── */
    #__recipe_print_container .allergen-grid {
      display: grid; grid-template-columns: repeat(9,1fr); gap: 6px;
    }
    #__recipe_print_container .allergen-cell {
      border-radius: 10px; padding: 8px 4px; text-align: center;
      background: #f5f5f7; border: 1.5px solid transparent;
    }
    #__recipe_print_container .allergen-cell.has {
      background: #fff1f0; border-color: #C8312B;
    }
    #__recipe_print_container .allergen-icon {
      font-size: 14px; margin-bottom: 3px; display: block; line-height: 1;
    }
    #__recipe_print_container .allergen-name {
      font-size: 8px; font-weight: 600; color: #8e8e93; margin-bottom: 2px;
    }
    #__recipe_print_container .allergen-cell.has .allergen-name { color: #C8312B; }
    #__recipe_print_container .allergen-value {
      font-size: 9px; font-weight: 700; color: #c7c7cc;
    }
    #__recipe_print_container .allergen-cell.has .allergen-value { color: #C8312B; }

    /* ── INGREDIENTS TABLE ── */
    #__recipe_print_container .ing-table {
      width: 100%; border-collapse: collapse;
    }
    #__recipe_print_container .ing-table thead tr {
      background: #1c1c1e;
    }
    #__recipe_print_container .ing-table thead th {
      font-size: 9px; font-weight: 600; letter-spacing: 0.8px; text-transform: uppercase;
      color: rgba(255,255,255,0.5); padding: 8px 12px; text-align: left;
    }
    #__recipe_print_container .ing-table thead th:first-child { border-radius: 8px 0 0 8px; }
    #__recipe_print_container .ing-table thead th:last-child  { border-radius: 0 8px 8px 0; }
    #__recipe_print_container .ing-table tbody tr:nth-child(odd)  { background: #f5f5f7; }
    #__recipe_print_container .ing-table tbody tr:nth-child(even) { background: #fff; }
    #__recipe_print_container .ing-table tbody td {
      font-size: 12.5px; padding: 9px 12px; color: #1c1c1e;
    }
    #__recipe_print_container .ing-table tbody td:first-child {
      border-radius: 6px 0 0 6px;
    }
    #__recipe_print_container .ing-table tbody td:last-child {
      border-radius: 0 6px 6px 0;
    }
    #__recipe_print_container .ing-qty-cell {
      font-weight: 700; color: #C8312B; white-space: nowrap; width: 90px;
    }
    #__recipe_print_container .ing-name-cell { font-weight: 500; }

    /* ── STEPS ── */
    #__recipe_print_container .prep-section { display: flex; flex-direction: column; gap: 14px; }
    #__recipe_print_container .stage-block {
      border-radius: 12px; overflow: hidden; border: 1px solid #e5e5ea;
    }
    #__recipe_print_container .stage-title {
      background: #f5f5f7; padding: 9px 14px;
      font-size: 11px; font-weight: 700; letter-spacing: 0.5px;
      color: #1c1c1e; display: flex; align-items: center; gap: 6px;
    }
    #__recipe_print_container .stage-block ol {
      margin: 0; padding: 12px 14px 12px 34px; display: flex; flex-direction: column; gap: 6px;
    }
    #__recipe_print_container .stage-block li {
      font-size: 12.5px; color: #3a3a3c; line-height: 1.5;
    }
    #__recipe_print_container .step-time {
      display: inline-block; background: #fff3cd; color: #856404;
      border-radius: 4px; padding: 1px 6px; font-size: 10px; font-weight: 700;
      margin-left: 6px;
    }
    #__recipe_print_container .empty-note {
      color: #c7c7cc; font-size: 12px; font-style: italic; padding: 8px 0;
    }

    /* ── COST CARDS ── */
    #__recipe_print_container .cost-grid {
      display: grid; grid-template-columns: repeat(3,1fr); gap: 10px; margin-bottom: 12px;
    }
    #__recipe_print_container .cost-cell {
      border-radius: 12px; padding: 14px 16px;
      background: #f5f5f7; position: relative; overflow: hidden;
    }
    #__recipe_print_container .cost-cell.primary {
      background: #1c1c1e;
    }
    #__recipe_print_container .cost-cell.accent-bg {
      background: #fff1f0; border: 1.5px solid #f5c4c2;
    }
    #__recipe_print_container .cost-label {
      font-size: 9px; color: #8e8e93; font-weight: 600;
      letter-spacing: 0.6px; text-transform: uppercase;
      margin-bottom: 8px; display: flex; align-items: center; gap: 5px;
    }
    #__recipe_print_container .cost-cell.primary .cost-label { color: rgba(255,255,255,0.4); }
    #__recipe_print_container .cost-value { font-size: 22px; font-weight: 800; color: #1c1c1e; }
    #__recipe_print_container .cost-cell.primary .cost-value { color: #C8312B; }
    #__recipe_print_container .cost-cell.accent-bg .cost-value { color: #C8312B; }
    #__recipe_print_container .cost-value.cost-ok  { color: #2a7d4f; }
    #__recipe_print_container .cost-value.cost-warn { color: #b07a00; }
    #__recipe_print_container .cost-value.cost-err  { color: #C8312B; }
    #__recipe_print_container .cost-sub { font-size: 10px; color: #8e8e93; margin-top: 4px; }
    #__recipe_print_container .cost-warn-text { color: #b07a00; font-size: 11px; font-weight: 600; }
    #__recipe_print_container .cost-badge {
      display: inline-block; background: rgba(200,49,43,0.12); color: #C8312B;
      border-radius: 4px; padding: 1px 5px; font-size: 8px; font-weight: 700; letter-spacing: 0.3px;
    }

    /* ── FOOTER ── */
    #__recipe_print_container .cc-footer {
      margin-top: 32px;
      background: #1c1c1e;
      border-radius: 12px;
      padding: 14px 20px;
      display: flex; justify-content: space-between; align-items: center;
    }
    #__recipe_print_container .cc-footer-brand {
      font-size: 11px; font-weight: 800; color: #C8312B; letter-spacing: 0.5px;
    }
    #__recipe_print_container .cc-footer-date {
      font-size: 10px; color: rgba(255,255,255,0.3); font-weight: 500;
    }
    #__recipe_print_container .cc-footer-tag {
      font-size: 10px; color: rgba(255,255,255,0.25); font-weight: 500;
    }

    @media print {
      body * { visibility: hidden !important; }
      #__recipe_print_container, #__recipe_print_container * { visibility: visible !important; }
      #__recipe_print_container { position: absolute !important; left:0; top:0; }
      #__recipe_print_close { display: none !important; }
    }
  `;
  document.head.appendChild(styleTag);

  const container = document.createElement("div");
  container.id = "__recipe_print_container";
  container.innerHTML = bodyHtml;
  container.style.cssText = "position:fixed;inset:0;background:#f2f2f7;z-index:99999;overflow:auto;padding:44px;max-width:820px;margin:0 auto;display:block;";

  const closeBtn = document.createElement("button");
  closeBtn.textContent = lang==="en"?"✕ Close preview":"✕ Cerrar vista previa";
  closeBtn.id = "__recipe_print_close";
  closeBtn.style.cssText = "position:fixed;top:16px;right:16px;background:#fff;color:#C8312B;border:1px solid #C8312B;border-radius:6px;padding:10px 16px;font-size:13px;cursor:pointer;z-index:100000;font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',system-ui,sans-serif;font-weight:600;";
  closeBtn.onclick = () => { container.remove(); document.title = origTitle; };
  container.appendChild(closeBtn);

  document.body.appendChild(container);
  const origTitle = document.title;
  const safeName = recName.replace(/[^a-z0-9\s\-_]/gi, "").trim().replace(/\s+/g, "_");
  document.title = `ChefCost_${safeName}`;
  setTimeout(() => { window.print(); document.title = origTitle; }, 150);
}

function Recipes() {
  const { ingredients, recipes, setRecipes, lang, currency, currentUser, viewOnly } = useApp();
  const isMobile = useIsMobile();
  const [cats,    setCats] = useState(DEFAULT_RECIPE_CATS);
  const [edit,    setEd]   = useState(null);
  const [addNew,  setAN]   = useState(false);
  const [fCat,    setFC]   = useState("all");
  const [sort,    setSort] = useState("name");
  const [recType, setRecType] = useState("prep"); // "prep" or "plate"

  useEffect(() => {
    async function loadCats() {
      const rid = currentUser?.restaurant_id;
      if (!rid) return;
      const { data, error } = await supabase.from("recipe_categories").select("*").eq("restaurant_id", rid);
      if (!error && data && data.length > 0) {
        setCats(prev => {
          const merged = [...prev];
          data.forEach(c => { if (!merged.find(m=>m.id===c.id)) merged.push(c); });
          return merged;
        });
      }
    }
    loadCats();
  }, [currentUser?.restaurant_id]);

  const filteredByType = recipes.filter(r => (r.recipe_type||"plate") === recType);
  const filtered = filteredByType
    .filter(r => fCat==="all" || r.category===fCat)
    .sort((a,b) => {
      if (sort==="margin") return calcRecipe(b,ingredients,recipes).margin - calcRecipe(a,ingredients,recipes).margin;
      if (sort==="cost")   return calcRecipe(b,ingredients,recipes).cpp   - calcRecipe(a,ingredients,recipes).cpp;
      return a.name.localeCompare(b.name);
    });
  const grouped = cats.map(c=>({...c,items:filtered.filter(r=>r.category===c.id)})).filter(c=>c.items.length>0);
  // Also show uncategorized
  const uncatItems = filtered.filter(r=>!cats.find(c=>c.id===r.category));
  if (uncatItems.length > 0) grouped.push({id:"__uncat",label:lang==="en"?"Uncategorized":"Sin categoría",label_en:"Uncategorized",color:TEXT2,items:uncatItems});

  async function save(u) {
    const rid = currentUser?.restaurant_id;
    const isExisting = recipes.some(r=>r.id===u.id);
    const numOrNull = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };
    const clean = {
      ...u,
      restaurant_id: rid,
      portions:      parseFloat(u.portions)||1,
      portion_size:  numOrNull(u.portion_size),
      waste_pct:     parseFloat(u.waste_pct)||0,
      selling_price: numOrNull(u.selling_price),
      target_margin: numOrNull(u.target_margin),
      total_yield:   numOrNull(u.total_yield),
      ingredients:   u.ingredients||[],
      steps:         u.steps||[],
      allergens:     u.allergens||[],
    };
    if (isExisting) {
      const { id, ...updateFields } = clean;
      const { error } = await supabase.from("recipes").update(updateFields).eq("id", id);
      if (error) { alert("Error guardando receta: "+error.message); return; }
      setRecipes(prev => prev.map(r=>r.id===u.id?clean:r));
    } else {
      const { id, ...insertFields } = clean;
      const { data, error } = await supabase.from("recipes").insert(insertFields).select().single();
      if (error) { alert("Error guardando receta: "+error.message); return; }
      setRecipes(prev => [...prev, data]);
    }
    setEd(null); setAN(false);
  }
  async function removeRecipe(id) {
    const rec = recipes.find(x=>x.id===id);
    const nm = rec?.name || "";
    if (!window.confirm(lang==="en" ? `Delete "${nm}"? This cannot be undone.` : `¿Eliminar "${nm}"? No se puede deshacer.`)) return;
    const { error } = await supabase.from("recipes").delete().eq("id", id);
    if (error) { alert("Error eliminando receta: "+error.message); return; }
    setRecipes(p=>p.filter(r=>r.id!==id));
  }
  async function addCat(label, labelEn) {
    const rid = currentUser?.restaurant_id;
    const id = label.toLowerCase().replace(/\s+/g,"-");
    if (!cats.find(c=>c.id===id)) {
      const colors=["#9D5D00","#C084FC","#38BDF8",ACCENT,"#C42B1C","#0062CC","#F472B6","#34D399"];
      const newCat = {id, label, label_en: labelEn||label, color:colors[cats.length%colors.length], restaurant_id: rid};
      const { error } = await supabase.from("recipe_categories").upsert(newCat);
      if (error) { console.error("Error guardando categoría:", error.message); }
      setCats(p=>[...p,newCat]);
    }
  }

  return (
    <div style={{padding:20,display:"flex",flexDirection:"column",gap:16}}>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:10}}>
        {(() => {
          const all = recipes.map(r=>({...r,...calcRecipe(r,ingredients,recipes)}));
          const plateRecipes = all.filter(r=>(r.recipe_type||"plate")==="plate");
          const best  = plateRecipes.length ? plateRecipes.reduce((b,r)=>r.margin>b.margin?r:b,plateRecipes[0]) : null;
          const worst = plateRecipes.length ? plateRecipes.reduce((b,r)=>r.margin<b.margin?r:b,plateRecipes[0]) : null;
          const avg   = plateRecipes.length ? plateRecipes.reduce((s,r)=>s+r.cpp,0)/plateRecipes.length : 0;
          return [
            {label:lang==="en"?"Dishes":"Platillos", value:plateRecipes.length, color:TEXT},
            {label:lang==="en"?"Prep recipes":"Prep recipes", value:recipes.filter(r=>(r.recipe_type||"plate")==="prep").length, color:TEXT},
            {label:t("bestMargin",lang), value:best?(lang==="en"&&best.name_en?best.name_en:best.name):"—", color:TEXT, small:true},
            {label:t("avgCost",lang), value:fmt(avg,currency), color:TEXT},
          ];
        })().map((s,i)=>(
          <div key={i} style={{background:SURF,border:`1px solid ${BDR}`,borderRadius:12,padding:"14px 16px"}}>
            <div style={{fontSize:13,color:TEXT2,marginBottom:4}}>{s.label}</div>
            <div style={{fontSize:s.small?15:22,fontWeight:700,color:s.color,lineHeight:1.3}}>{s.value}</div>
          </div>
        ))}
      </div>

      {/* Type tabs */}
      <div style={{display:"flex",gap:4,background:SURF2,borderRadius:10,padding:4,width:"fit-content"}}>
        {[["prep",lang==="en"?"Prep recipes":"Prep recipes"],["plate",lang==="en"?"Dishes":"Platillos"]].map(([id,label])=>(
          <button key={id} style={{background:recType===id?SURF:"transparent",color:recType===id?TEXT:TEXT2,border:"none",borderRadius:8,padding:"8px 16px",fontSize:12,fontWeight:recType===id?600:400,cursor:"pointer",display:"inline-flex",alignItems:"center",gap:6}} onClick={()=>{setRecType(id);setFC("all");}}>
            {label}
            <span style={{fontSize:10,background:recType===id?"rgba(200,49,43,0.10)":SURF2,color:recType===id?ACCENT:TEXT2,padding:"1px 6px",borderRadius:99}}>
              {recipes.filter(r=>(r.recipe_type||"plate")===id).length}
            </span>
          </button>
        ))}
      </div>

      <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
        <select style={g.sel} value={fCat} onChange={e=>setFC(e.target.value)}>
          <option value="all">{t("all",lang)}</option>
          {cats.map(c=><option key={c.id} value={c.id}>{lang==="en"&&c.label_en?c.label_en:c.label}</option>)}
        </select>
        <select style={g.sel} value={sort} onChange={e=>setSort(e.target.value)}>
          <option value="name">{t("sortAZ",lang)}</option>
          <option value="margin">{t("sortMarginBest",lang)}</option>
          <option value="cost">{t("sortCostHigh",lang)}</option>
        </select>
        <button style={g.btnS} onClick={()=>exportRecipes(recipes,ingredients,lang)}><i className="ti ti-file-spreadsheet" style={{color:FC_OK}}/>{lang==="en"?"Excel":"Excel"}</button>
        {!viewOnly&&<button style={{...g.btnP,marginLeft:"auto"}} onClick={()=>setAN(true)}><i className="ti ti-plus"/>{t("newRecipe",lang)}</button>}
      </div>

      {grouped.length===0&&<div style={{...g.card,padding:40,textAlign:"center"}}>
        <i className={`ti ${recType==="prep"?"ti-tool":"ti-book"}`} style={{fontSize:44,color:TEXT2,display:"block",marginBottom:12}}/>
        <div style={{fontSize:14,fontWeight:600,marginBottom:6}}>{recType==="prep"?(lang==="en"?"No prep recipes yet":"Sin prep recipes todavía"):(lang==="en"?"No dishes yet":"Sin platillos todavía")}</div>
        <div style={{fontSize:11,color:TEXT2,marginBottom:16}}>{recType==="prep"?(lang==="en"?"Create sauces, bases, marinades and other preparations":"Crea salsas, bases, marinadas y otras preparaciones"):(lang==="en"?"Create your menu dishes here":"Crea los platos de tu menú aquí")}</div>
        {!viewOnly&&<button style={g.btnP} onClick={()=>setAN(true)}><i className="ti ti-plus"/>{t("newRecipe",lang)}</button>}
      </div>}

      {grouped.map(cat=>(
        <div key={cat.id} style={g.card}>
          <div style={g.catH(cat.color)}><span aria-hidden="true" style={{width:10,height:10,borderRadius:"50%",background:cat.color,flexShrink:0}}/>{lang==="en"&&cat.label_en?cat.label_en:cat.label}<span style={{fontSize:13,fontWeight:400,color:TEXT2}}>{cat.items.length}</span></div>
          {isMobile ? (
            <div>
              {cat.items.map((r, idx) => {
                const c = calcRecipe(r, ingredients, recipes);
                const hasSell = !!(r.selling_price && parseFloat(r.selling_price) > 0);
                return (
                  <div key={r.id} style={{position:"relative",display:"flex",alignItems:"center",gap:10,padding:"10px 12px 10px 16px",minHeight:56}}>
                    {idx>0&&<span aria-hidden="true" style={{position:"absolute",left:16,right:0,top:0,height:1,background:BDR}}/>}
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{fontSize:15,color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{lang==="en"&&r.name_en?r.name_en:r.name}</div>
                      <div style={{fontSize:12,color:TEXT2}}>
                        {lang==="en"?"Cost/portion":"Costo/porción"} <b style={{color:TEXT}}>{fmt(c.cpp,currency)}</b>
                        {hasSell && <> · {lang==="en"?"Price":"Venta"} <b style={{color:TEXT}}>{fmt(parseFloat(r.selling_price),currency)}</b></>}
                      </div>
                    </div>
                    {hasSell && <span style={{...g.badge(mType(c.margin)),flexShrink:0}}>{c.margin.toFixed(0)}%</span>}
                    <button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>askAndPrintRecipe(r,ingredients,lang,recipes,currency)} title={lang==="en"?"Download PDF":"Descargar PDF"} aria-label={`${lang==="en"?"Download PDF":"Descargar PDF"}: ${r.name}`}><i className="ti ti-file-download" style={{fontSize:17}}/></button>
                    {!viewOnly&&<><button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>setEd(r)} title={t("edit",lang)} aria-label={`${t("edit",lang)}: ${r.name}`}><i className="ti ti-pencil" style={{fontSize:17}}/></button>
                    <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>removeRecipe(r.id)} title={t("delete",lang)} aria-label={`${t("delete",lang)}: ${r.name}`}><i className="ti ti-trash" style={{fontSize:17}}/></button></>}
                  </div>
                );
              })}
            </div>
          ) : (
          <div style={{overflowX:"auto"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
              <thead><tr>
                <th style={g.th}>{t("dish",lang)}</th><th style={g.th}>{t("portions",lang)}</th><th style={g.th}>{t("size",lang)}</th>
                <th style={g.th}>{t("waste",lang)}</th><th style={g.th}>{t("cost",lang)}</th><th style={g.th}>{t("costWaste",lang)}</th>
                <th style={g.th}>{t("costPerPortion",lang)}</th>
                <th style={g.th}>{lang==="en"?"Sell price":"P.Venta"}</th>
                <th style={g.th}>{lang==="en"?"Suggested price":"Precio sugerido"}</th>
                <th style={g.th}>{t("margin",lang)}</th><th style={g.th}>{t("allergensCol",lang)}</th><th style={g.th}>{t("actions",lang)}</th>
              </tr></thead>
              <tbody>
                {cat.items.map(r=>{
                  const c=calcRecipe(r,ingredients,recipes);
                  // Suggested price = cost per portion / 0.30 (30% food cost target)
                  const sugTarget = r.target_margin ? (r.target_margin/100) : 0.70;
                  const sugPrice  = c.cpp > 0 ? c.cpp / (1 - sugTarget) : null;
                  const hasSell   = r.selling_price && parseFloat(r.selling_price) > 0;
                  const fc        = hasSell ? (c.cpp / parseFloat(r.selling_price)) * 100 : null;
                  const fcHigh    = fc !== null && fc > 35;
                  return (
                    <tr key={r.id} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                      <td style={{...g.td,fontWeight:600}}>{lang==="en"&&r.name_en?r.name_en:r.name}</td>
                      <td style={g.td}>{r.portions}</td>
                      <td style={g.td}>{r.portion_size?<span>{r.portion_size} {r.portion_unit}</span>:"—"}</td>
                      <td style={g.td}><span style={g.badge("warn")}>{r.waste_pct}%</span></td>
                      <td style={{...g.td,color:TEXT2}}>{fmt(c.raw,currency)}</td>
                      <td style={g.td}>{fmt(c.total,currency)}</td>
                      <td style={{...g.td,fontWeight:700}}>{currency}{c.cpp.toFixed(3)}</td>
                      <td style={g.td}>
                        {hasSell
                          ? <span style={{fontWeight:600,color:fcHigh?FC_ERR:TEXT}}>{fmt(parseFloat(r.selling_price),currency)}</span>
                          : <span style={{fontSize:11,color:TEXT2}}>—</span>}
                      </td>
                      <td style={g.td}>
                        {sugPrice !== null && (
                          <div style={{display:"flex",flexDirection:"column",gap:2}}>
                            <span style={{fontWeight:600,color:TEXT,fontSize:13}}>{fmt(sugPrice,currency)}</span>
                            <span style={{fontSize:11,color:TEXT2}}>
                              {r.target_margin
                                ? `${r.target_margin}% ${lang==="en"?"margin":"margen"}`
                                : lang==="en"?"30% food cost":"30% costo alim."}
                            </span>
                            {fcHigh && hasSell && (
                              <span style={{...g.badge("err"),alignSelf:"flex-start"}}>
                                <i className="ti ti-alert-triangle" aria-hidden="true"/>{lang==="en"?"Reprice":"Revisar"}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td style={g.td}>
                        <div style={{display:"flex",alignItems:"center",gap:6}}>
                          <div style={{width:40,height:4,background:BDR,borderRadius:99,overflow:"hidden"}}>
                            <div style={{height:4,width:`${Math.min(c.margin,100)}%`,background:mColor(c.margin),borderRadius:99}}/>
                          </div>
                          <span style={g.badge(mType(c.margin))}>{c.margin.toFixed(1)}%</span>
                        </div>
                      </td>
                      <td style={g.td}>
                        {r.allergens&&r.allergens.length>0
                          ? <div style={{display:"flex",gap:2,flexWrap:"wrap"}} title={r.allergens.map(id=>ALLERGENS.find(a=>a.id===id)?.label).join(", ")}>
                              {r.allergens.slice(0,4).map(id=>{const a=ALLERGENS.find(x=>x.id===id);return a?<span key={id} style={{fontSize:14}}>{a.icon}</span>:null;})}
                              {r.allergens.length>4&&<span style={{fontSize:10,color:TEXT2}}>+{r.allergens.length-4}</span>}
                            </div>
                          : <span style={{fontSize:11,color:TEXT2}}>—</span>
                        }
                      </td>
                      <td style={g.td}>
                        <div style={{display:"flex",gap:5}}>
                          <button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>askAndPrintRecipe(r,ingredients,lang,recipes,currency)} title={lang==="en"?"Download PDF":"Descargar PDF"} aria-label={`${lang==="en"?"Download PDF":"Descargar PDF"}: ${r.name}`}><i className="ti ti-file-download" style={{fontSize:17}}/></button>
                          {!viewOnly&&<><button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>setEd(r)} title={t("edit",lang)} aria-label={`${t("edit",lang)}: ${r.name}`}><i className="ti ti-pencil" style={{fontSize:17}}/></button>
                          <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>removeRecipe(r.id)} title={t("delete",lang)} aria-label={`${t("delete",lang)}: ${r.name}`}><i className="ti ti-trash" style={{fontSize:17}}/></button></>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}
        </div>
      ))}
      {(edit||addNew)&&<RecipeModal recipe={edit} isNew={addNew} onSave={save} onClose={()=>{setEd(null);setAN(false);}} ingredients={ingredients} cats={cats} onAddCat={addCat} lang={lang} allRecipes={recipes} defaultType={recType}/>}
    </div>
  );
}

const ALLERGENS=[{id:"gluten",label:"Gluten",label_en:"Gluten",icon:"🌾"},{id:"lacteos",label:"Lácteos",label_en:"Dairy",icon:"🥛"},{id:"huevo",label:"Huevo",label_en:"Egg",icon:"🥚"},{id:"frutos_secos",label:"Frutos secos",label_en:"Tree nuts",icon:"🌰"},{id:"cacahuate",label:"Cacahuate",label_en:"Peanut",icon:"🥜"},{id:"soya",label:"Soya",label_en:"Soy",icon:"🫘"},{id:"mariscos",label:"Mariscos",label_en:"Shellfish",icon:"🦐"},{id:"pescado",label:"Pescado",label_en:"Fish",icon:"🐟"},{id:"sesamo",label:"Sésamo",label_en:"Sesame",icon:"⚪"}];
const STAGES=[{id:"prep",label:"Preparación",label_en:"Preparation",icon:"🔪",color:"#0062CC"},{id:"coccion",label:"Cocción",label_en:"Cooking",icon:"🔥",color:"#9D5D00"},{id:"montaje",label:"Montaje",label_en:"Assembly",icon:"🍽️",color:ACCENT}];

function RecipeModal({recipe:init,isNew,onSave,onClose,ingredients,cats,onAddCat,lang,allRecipes=[],defaultType="plate"}) {
  const { currency, unitSystem } = useApp();
  const _rdu = defaultUnits(unitSystem);
  const blank={id:Date.now(),name:"",name_en:"",category:cats[0]?.id||"",recipe_type:defaultType,portions:1,portion_size:"",portion_unit:_rdu.unit_use,waste_pct:5,selling_price:"",target_margin:"",ingredients:[],steps:[],allergens:[],prep_time:"",cook_time:"",shelf_life:"",total_yield:"",yield_unit:unitSystem==="metric"?"L":"gal"};
  const [r,setR]=useState(init||blank);
  const [cm,setCM]=useState("price");
  const [bm,setBM]=useState(false);
  const [bs,setBS]=useState(r.portions||1);
  const [nc,setNC]=useState("");
  const [ncEn,setNCEn]=useState("");
  const [snc,setSNC]=useState(false);
  const [activeTab,setActiveTab]=useState("ingredients");
  const sr=(k,v)=>setR(x=>({...x,[k]:v}));
  const addI=()=>setR(x=>({...x,ingredients:[...x.ingredients,{id:Date.now(),ing_id:"",qty:"",unit:_rdu.unit_use}]}));
  const upI=(idx,k,v)=>setR(x=>{const a=[...x.ingredients];a[idx]={...a[idx],[k]:v};return{...x,ingredients:a}});
  const rmI=(idx)=>setR(x=>({...x,ingredients:x.ingredients.filter((_,i)=>i!==idx)}));
  const addStep=(stage)=>setR(x=>({...x,steps:[...(x.steps||[]),{id:Date.now(),stage,text:"",time:""}]}));
  const upStep=(id,k,v)=>setR(x=>({...x,steps:x.steps.map(s=>s.id===id?{...s,[k]:v}:s)}));
  const rmStep=(id)=>setR(x=>({...x,steps:x.steps.filter(s=>s.id!==id)}));
  const toggleAllergen=(aid)=>setR(x=>({...x,allergens:(x.allergens||[]).includes(aid)?x.allergens.filter(a=>a!==aid):[...(x.allergens||[]),aid]}));
  const c=calcRecipe(r,ingredients,allRecipes);
  const dp=bm?parseInt(bs)||1:parseInt(r.portions)||1;
  const cpp=bm?c.total/dp:c.cpp;
  const sug=r.target_margin?cpp/(1-parseFloat(r.target_margin)/100):null;
  const lm=r.selling_price?((parseFloat(r.selling_price)-cpp)/parseFloat(r.selling_price))*100:null;
  return (
    <div style={g.modal}>
      <div style={g.mbox} onClick={e=>e.stopPropagation()}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span style={{fontSize:17,fontWeight:600}}>{isNew?t("newRecipe",lang):t("editRecipe",lang)}</span>
          <div style={{display:"flex",gap:8,alignItems:"center"}}>
            <div style={{display:"flex",gap:4,background:SURF2,borderRadius:8,padding:3}}>
              {[["plate",lang==="en"?"Dish":"Platillo"],["prep",lang==="en"?"Prep":"Prep"]].map(([id,label])=>(
                <button key={id} style={{background:r.recipe_type===id?SURF:"transparent",color:r.recipe_type===id?TEXT:TEXT2,border:"none",borderRadius:6,padding:"5px 10px",fontSize:11,fontWeight:r.recipe_type===id?600:400,cursor:"pointer"}} onClick={()=>sr("recipe_type",id)}>
                  {label}
                </button>
              ))}
            </div>
            <button style={g.btnS} onClick={onClose}><i className="ti ti-x"/></button>
          </div>
        </div>
        <div style={{display:"flex",gap:10}}>
          <div style={{flex:2,display:"flex",flexDirection:"column",gap:8}}>
            <div>
              <label style={g.lbl}>{t("nameEs",lang)}</label>
              <input style={g.inp} value={r.name} onChange={e=>sr("name",e.target.value)} placeholder="ej: Tacos de Carne"/>
            </div>
            <div>
              <label style={g.lbl}>{t("nameEn",lang)} <span style={{color:TEXT2,fontWeight:400}}>— {t("optional",lang)}</span></label>
              <input style={g.inp} value={r.name_en||""} onChange={e=>sr("name_en",e.target.value)} placeholder="e.g: Beef Tacos"/>
            </div>
          </div>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{t("category",lang)}</label>
            <div style={{display:"flex",gap:5}}>
              <select style={{...g.sel,flex:1}} value={r.category} onChange={e=>sr("category",e.target.value)}>{cats.map(c=><option key={c.id} value={c.id}>{lang==="en"&&c.label_en?c.label_en:c.label}</option>)}</select>
              <button style={{...g.btnI,color:snc?ACCENT:TEXT}} onClick={e=>{e.preventDefault();e.stopPropagation();setSNC(v=>!v);}}><i className={`ti ${snc?"ti-x":"ti-plus"}`}/>{snc?t("cancel",lang):t("newCat",lang)}</button>
            </div>
            {snc&&<div style={{display:"flex",flexDirection:"column",gap:5,marginTop:4}} onClick={e=>e.stopPropagation()}>
              <input style={g.inp} placeholder={lang==="en"?"Category name (Spanish)":"Nombre categoría (Español)"} value={nc} autoFocus onChange={e=>setNC(e.target.value)}/>
              <input style={g.inp} placeholder={lang==="en"?"Category name (English) — optional":"Nombre categoría (English) — opcional"} value={ncEn} onChange={e=>setNCEn(e.target.value)}/>
              <button style={g.btnP} onClick={()=>{if(nc.trim()){const id=nc.trim().toLowerCase().replace(/\s+/g,"-");onAddCat(nc.trim(),ncEn.trim());sr("category",id);setNC("");setNCEn("");setSNC(false);}}}>OK</button>
            </div>}
          </div>
        </div>
        <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
          <div style={{flex:"1 1 170px",display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{lang==="en"?"Total yield":"Rendimiento total"}</label>
            <div style={{display:"flex",gap:5}}>
              <input style={{...g.inp,flex:1,minWidth:64}} type="text" inputMode="decimal" placeholder={lang==="en"?"e.g: 3.5":"ej: 3.5"} value={r.total_yield||""} onChange={e=>{
                const yield_val = e.target.value;
                sr("total_yield", yield_val);
                // Auto-calculate portion size
                const portions = parseFloat(r.portions)||1;
                const yieldNum = parseFloat(yield_val)||0;
                if(yieldNum>0 && portions>0) sr("portion_size", (yieldNum/portions).toFixed(3));
              }}/>
              <select style={g.sel} value={r.yield_unit||"L"} onChange={e=>{sr("yield_unit",e.target.value);sr("portion_unit",e.target.value);}}>
                {getUnits(lang).map(u=><option key={u}>{u}</option>)}
              </select>
            </div>
          </div>
          <div style={{flex:"1 1 90px",display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("portions",lang)}</label><input style={g.inp} type="text" inputMode="decimal" value={r.portions} onChange={e=>{
            sr("portions",e.target.value);
            // Recalculate portion size when portions change
            const portions = parseFloat(e.target.value)||1;
            const yieldNum = parseFloat(r.total_yield)||0;
            if(yieldNum>0 && portions>0) sr("portion_size", (yieldNum/portions).toFixed(3));
          }}/></div>
          <div style={{flex:"1 1 170px",display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{t("portionSize",lang)} <span style={{fontSize:11,color:TEXT2}}>{r.total_yield?lang==="en"?"(auto)":"(auto)":""}</span></label>
            <div style={{display:"flex",gap:5}}>
              <input style={{...g.inp,flex:1,minWidth:64}} type="text" inputMode="decimal" placeholder="4" value={r.portion_size||""} onChange={e=>sr("portion_size",e.target.value)} readOnly={!!r.total_yield}/>
              <select style={g.sel} value={r.portion_unit||_rdu.unit_use} onChange={e=>sr("portion_unit",e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select>
            </div>
          </div>
          <div style={{flex:"1 1 90px",display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{t("wastePct",lang)}</label>
            <div style={{display:"flex",gap:5,alignItems:"center"}}><input style={{...g.inp,minWidth:56}} type="text" inputMode="decimal" value={r.waste_pct} onChange={e=>sr("waste_pct",e.target.value)}/><span style={{color:TEXT2,fontSize:12}}>%</span></div>
          </div>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{t("batch",lang)}</label>
            <div style={{display:"flex",alignItems:"center",gap:8,marginTop:4}}>
              <div style={{width:34,height:18,borderRadius:99,background:bm?"rgba(200,49,43,0.20)":BDR,cursor:"pointer",position:"relative"}} onClick={()=>setBM(v=>!v)}>
                <div style={{position:"absolute",top:2,left:bm?16:2,width:14,height:14,borderRadius:99,background:bm?ACCENT:TEXT2,transition:"all 0.2s"}}/>
              </div>
              <span style={{fontSize:11,color:bm?ACCENT:TEXT2}}>{bm?"ON":"OFF"}</span>
            </div>
          </div>
        </div>
        {/* Yield summary box */}
        {r.total_yield&&parseFloat(r.total_yield)>0&&<div style={{background:"rgba(200,49,43,0.04)",border:"1px solid rgba(200,49,43,0.10)",borderRadius:8,padding:"10px 14px",fontSize:11,display:"flex",gap:20}}>
          <span style={{color:TEXT2}}>{lang==="en"?"Total yield:":"Rendimiento:"} <strong style={{color:ACCENT}}>{r.total_yield} {r.yield_unit||"L"}</strong></span>
          <span style={{color:TEXT2}}>{lang==="en"?"Portions:":"Porciones:"} <strong style={{color:ACCENT}}>{r.portions}</strong></span>
          <span style={{color:TEXT2}}>{lang==="en"?"Per portion:":"Por porción:"} <strong style={{color:ACCENT}}>{r.portion_size} {r.portion_unit}</strong></span>
        </div>}
        {bm&&<div style={{background:SURF2,borderRadius:8,padding:"10px 14px",fontSize:11,color:ACCENT}}>
          {t("batch",lang)}: <input style={{...g.inp,width:60,display:"inline-block"}} type="text" inputMode="decimal" value={bs} onChange={e=>setBS(e.target.value)}/> {t("portions",lang).toLowerCase()} = <strong>{currency}{cpp.toFixed(3)}</strong>/{lang==="en"?"portion":"porción"}
        </div>}

        <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
          <div style={{flex:1}}><label style={g.lbl}>{t("prepTime",lang)}</label><input style={g.inp} placeholder={lang==="en"?"e.g: 25 min":"ej: 25 min"} value={r.prep_time||""} onChange={e=>sr("prep_time",e.target.value)}/></div>
          <div style={{flex:1}}><label style={g.lbl}>{t("cookTime",lang)}</label><input style={g.inp} placeholder={lang==="en"?"e.g: 15 min":"ej: 15 min"} value={r.cook_time||""} onChange={e=>sr("cook_time",e.target.value)}/></div>
          <div style={{flex:1}}><label style={g.lbl}>{t("shelfLife",lang)}</label><input style={g.inp} placeholder={lang==="en"?"e.g: 7 days":"ej: 7 días"} value={r.shelf_life||""} onChange={e=>sr("shelf_life",e.target.value)}/></div>
        </div>

        <div style={{display:"flex",gap:4,background:SURF2,borderRadius:10,padding:4,width:"fit-content"}}>
          {[["ingredients",t("tabIngredients",lang),"ti-basket"],["steps",t("tabSteps",lang),"ti-list-numbers"],["allergens",t("tabAllergens",lang),"ti-alert-triangle"]].map(([id,label,icon])=>(
            <button key={id} style={{background:activeTab===id?SURF:"transparent",color:activeTab===id?TEXT:TEXT2,border:"none",borderRadius:8,padding:"7px 14px",fontSize:11,fontWeight:activeTab===id?600:400,cursor:"pointer",display:"inline-flex",alignItems:"center",gap:5}} onClick={()=>setActiveTab(id)}>
              <i className={`ti ${icon}`}/>{label}
              {id==="allergens"&&r.allergens&&r.allergens.length>0&&<span style={{background:"rgba(196,43,28,0.2)",color:"#C42B1C",fontSize:9,padding:"1px 5px",borderRadius:99,fontWeight:700}}>{r.allergens.length}</span>}
            </button>
          ))}
        </div>

        {activeTab==="ingredients"&&<>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span style={{fontSize:12,fontWeight:600}}>{t("tabIngredients",lang)}</span>
          <div style={{display:"flex",gap:6}}>
            {r.recipe_type==="plate"&&allRecipes.filter(pr=>(pr.recipe_type||"plate")==="prep"&&pr.id!==r.id).length>0&&(
              <button style={g.btnI} onClick={()=>setR(x=>({...x,ingredients:[...x.ingredients,{id:Date.now(),type:"prep",prep_id:"",qty:"",unit:"L"}]}))}><i className="ti ti-tools" style={{fontSize:12}}/>{lang==="en"?"Add prep":"Agregar prep"}</button>
            )}
            <button style={g.btnP} onClick={addI}><i className="ti ti-plus"/>{t("addIngredient",lang)}</button>
          </div>
        </div>
        {r.ingredients.map((ri,idx)=>{
          // Prep recipe ingredient
          if (ri.type === "prep") {
            const prepRecipes = allRecipes.filter(pr=>(pr.recipe_type||"plate")==="prep"&&pr.id!==r.id);
            const prepRec = allRecipes.find(pr=>pr.id===ri.prep_id);
            const prepCost = prepRec ? calcRecipe(prepRec,ingredients,allRecipes) : null;
            const { amt: yieldAmt, unit: yieldUnit } = prepRec ? prepYield(prepRec) : { amt:1, unit:"L" };
            const costPerYieldUnit = prepCost ? prepCost.total / yieldAmt : 0;
            const lc = costPerYieldUnit * prepQtyInYieldUnit(parseFloat(ri.qty)||0, ri.unit && ri.unit.trim() ? ri.unit : "", yieldUnit);
            return (
              <div key={ri.id||idx} style={{display:"flex",gap:8,alignItems:"flex-end",background:"rgba(0,98,204,0.06)",border:"1px solid rgba(0,98,204,0.2)",borderRadius:8,padding:"8px 10px"}}>
                <div style={{flex:2,display:"flex",flexDirection:"column",gap:4}}>
                  <label style={{...g.lbl,fontSize:9,color:"#0062CC"}}>{lang==="en"?"Prep recipe":"Prep recipe"}</label>
                  <select style={{...g.sel,width:"100%"}} value={ri.prep_id||""} onChange={e=>upI(idx,"prep_id",parseInt(e.target.value))}>
                    <option value="">{lang==="en"?"— Select prep —":"— Seleccionar prep —"}</option>
                    {prepRecipes.map(pr=><option key={pr.id} value={pr.id}>{lang==="en"&&pr.name_en?pr.name_en:pr.name} ({+prepYield(pr).amt.toFixed(2)} {prepYield(pr).unit})</option>)}
                  </select>
                </div>
                <div style={{flex:1,display:"flex",flexDirection:"column",gap:4}}><label style={{...g.lbl,fontSize:9}}>{t("quantity",lang)}</label><input style={g.inp} type="text" inputMode="decimal" value={ri.qty} onChange={e=>upI(idx,"qty",e.target.value)}/></div>
                <div style={{flex:1,display:"flex",flexDirection:"column",gap:4}}><label style={{...g.lbl,fontSize:9}}>{t("unit",lang)}</label>
                  <select style={{...g.sel,width:"100%"}} value={ri.unit} onChange={e=>upI(idx,"unit",e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select>
                </div>
                <div style={{fontSize:11,color:lc>0?"#0062CC":TEXT2,fontWeight:600,paddingBottom:6,minWidth:50,textAlign:"right"}}>{currency}{lc.toFixed(3)}</div>
                <button style={{...g.btnD,marginBottom:1}} onClick={()=>rmI(idx)}><i className="ti ti-trash"/></button>
              </div>
            );
          }
          // Regular ingredient
          const ing=ingredients.find(i=>i.id===parseInt(ri.ing_id));
          const recipeUnit = ri.unit && ri.unit.trim() ? ri.unit : (ing?.unit_use || "");
          const recipeQtyNum = parseFloat(ri.qty)||0;
          let lc = 0;
          let unitMismatchWarn = false;
          if (ing) {
            const conv = qtyInIngUse(recipeQtyNum, recipeUnit, ing);
            unitMismatchWarn = !conv.ok;
            lc = conv.qty * getCostPerBaseUnit(ing);
          }
          return (
            <div key={ri.id||idx} style={{display:"flex",flexDirection:"column",gap:4}}>
            {unitMismatchWarn && ing && (
              <div style={{fontSize:10,color:FC_WARN,background:WARN_BG,border:`1px solid ${WARN_BDR}`,padding:"5px 10px",borderRadius:6,display:"flex",gap:6,alignItems:"center"}}>
                <i className="ti ti-alert-triangle" style={{flexShrink:0}}/>
                {lang==="en"
                  ? `Unit mismatch: the recipe uses "${recipeUnit}" (${WEIGHT_UNITS.has(recipeUnit)?"weight":"volume"}) but "${ing.name}" is measured in "${ing.unit_use}" (${WEIGHT_UNITS.has(ing.unit_use)?"weight":"volume"}). Cost is not correct: edit the ingredient and fill in "Weight of 1 cup", or use a ${WEIGHT_UNITS.has(ing.unit_use)?"weight":"volume"} unit here.`
                  : `Unidades incompatibles: la receta usa "${recipeUnit}" (${WEIGHT_UNITS.has(recipeUnit)?"peso":"volumen"}) pero "${ing.name}" está en "${ing.unit_use}" (${WEIGHT_UNITS.has(ing.unit_use)?"peso":"volumen"}). El costo no es correcto: edita el ingrediente y llena "Peso de 1 taza", o usa aquí una unidad de ${WEIGHT_UNITS.has(ing.unit_use)?"peso":"volumen"}.`}
              </div>
            )}
            <div style={{display:"flex",gap:8,alignItems:"flex-end",background:unitMismatchWarn?WARN_BG:SURF2,border:unitMismatchWarn?`1px solid ${WARN_BDR}`:"none",borderRadius:8,padding:"8px 10px"}}>
              <div style={{flex:2,display:"flex",flexDirection:"column",gap:4}}><label style={{...g.lbl,fontSize:9}}>{t("tabIngredients",lang).slice(0,-1)}</label>
                <select style={{...g.sel,width:"100%"}} value={ri.ing_id} onChange={e=>{
                  const newId = parseInt(e.target.value);
                  const newIng = ingredients.find(i=>i.id===newId);
                  upI(idx,"ing_id",newId);
                  if(newIng) upI(idx,"unit",newIng.unit_use);
                }}>
                  <option value="">{t("selectIngredient",lang)}</option>
                  {ingredients.map(i=><option key={i.id} value={i.id}>{i.name} ({i.unit_use})</option>)}
                </select>
              </div>
              <div style={{flex:1,display:"flex",flexDirection:"column",gap:4}}><label style={{...g.lbl,fontSize:9}}>{t("quantity",lang)}</label><input style={g.inp} type="text" inputMode="decimal" value={ri.qty} onChange={e=>upI(idx,"qty",e.target.value)}/></div>
              <div style={{flex:1,display:"flex",flexDirection:"column",gap:4}}><label style={{...g.lbl,fontSize:9}}>{t("unit",lang)}</label>
                <select style={{...g.sel,width:"100%"}} value={ri.unit} onChange={e=>upI(idx,"unit",e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select>
              </div>
              <div style={{fontSize:11,color:lc>0?(unitMismatchWarn?FC_WARN:ACCENT):TEXT2,fontWeight:600,paddingBottom:6,minWidth:50,textAlign:"right"}}>{unitMismatchWarn&&<i className="ti ti-alert-triangle" style={{marginRight:3}}/>}{currency}{lc.toFixed(3)}</div>
              <button style={{...g.btnD,marginBottom:1}} onClick={()=>rmI(idx)}><i className="ti ti-trash"/></button>
            </div>
            </div>
          );
        })}
        {c.total>0&&<div style={{background:SURF2,borderRadius:12,padding:"14px 16px",display:"flex",flexDirection:"column",gap:6}}>
          <div style={{fontSize:11,fontWeight:700}}><i className="ti ti-calculator" style={{marginRight:6,color:ACCENT}}/>{t("costSummary",lang)}</div>
          {[
            [c.pack>0?(lang==="en"?"Food":"Comida"):t("ingredientsCost",lang),`${currency}${(c.pack>0?c.food:c.raw).toFixed(3)}`,TEXT],
            ...(c.pack>0?[[lang==="en"?"Packaging":"Empaque",`${currency}${c.pack.toFixed(3)}`,TEXT]]:[]),
            [t("waste",lang)+" ("+(parseFloat(r.waste_pct)||0)+"%)",`+${currency}${c.waste.toFixed(3)}`,"#9D5D00"],
            [t("total2",lang),`${currency}${c.total.toFixed(3)}`,ACCENT,"top"],
            [t("byPortion",lang),`${currency}${cpp.toFixed(3)}`,ACCENT,"bold"],
          ].map(([l,v,col,kind],i)=>(
            <div key={i} style={{display:"flex",justifyContent:"space-between",fontSize:12,borderTop:kind==="top"?`1px solid ${BDR}`:"none",paddingTop:kind==="top"?6:0,fontWeight:kind?700:400}}>
              <span style={{color:TEXT2}}>{l}</span><span style={{color:col}}>{v}</span>
            </div>
          ))}
        </div>}
        {c.total>0&&r.recipe_type!=="prep"&&<div style={{background:"rgba(200,49,43,0.04)",border:"1px solid rgba(200,49,43,0.10)",borderRadius:12,padding:"14px 16px",display:"flex",flexDirection:"column",gap:10}}>
          <div style={{display:"flex",gap:6}}>
            {["price","margin"].map(m=>(
              <button key={m} style={{...(cm===m?g.btnP:{...g.btnS,color:TEXT2}),fontSize:11,padding:"5px 12px"}} onClick={()=>setCM(m)}>
                {m==="price"?<><i className="ti ti-tag"/>{t("priceToMargin",lang)}</>:<><i className="ti ti-trending-up"/>{t("marginToPrice",lang)}</>}
              </button>
            ))}
          </div>
          {cm==="price"&&<div style={{display:"flex",gap:10,alignItems:"flex-end"}}>
            <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("sellingPrice",lang)}</label><input style={g.inp} type="text" inputMode="decimal" value={r.selling_price||""} onChange={e=>sr("selling_price",e.target.value)}/></div>
            {lm!==null&&<div style={{flex:1}}><div style={{fontSize:11,color:TEXT2,marginBottom:4}}>{t("margin",lang)}</div><div style={{fontSize:22,fontWeight:700,color:mColor(lm)}}>{lm.toFixed(1)}%</div></div>}
          </div>}
          {cm==="margin"&&<div style={{display:"flex",gap:10,alignItems:"flex-end"}}>
            <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}><label style={g.lbl}>{t("targetMargin",lang)}</label><div style={{display:"flex",gap:5}}><input style={g.inp} type="text" inputMode="decimal" value={r.target_margin||""} onChange={e=>sr("target_margin",e.target.value)}/><span style={{color:TEXT2,fontSize:12,paddingBottom:6}}>%</span></div></div>
            {sug!==null&&<div style={{flex:1}}><div style={{fontSize:11,color:TEXT2,marginBottom:4}}>{t("suggestedPrice",lang)}</div><div style={{fontSize:22,fontWeight:700,color:ACCENT}}>{fmt(sug,currency)}</div></div>}
          </div>}
        </div>}
        {c.total>0&&r.recipe_type==="prep"&&<div style={{background:"rgba(0,98,204,0.05)",border:"1px solid rgba(0,98,204,0.15)",borderRadius:12,padding:"14px 16px",fontSize:12,color:"#0062CC"}}>
          <i className="ti ti-info-circle" style={{marginRight:6}}/>
          {lang==="en"
            ? "Prep recipes don't have a selling price — they are used as components inside other recipes."
            : "Las prep recipes no tienen precio de venta — se usan como componente dentro de otras recetas."}
        </div>}
        </>}

        {activeTab==="steps"&&<div style={{display:"flex",flexDirection:"column",gap:14}}>
          {STAGES.map(stage=>{
            const stageSteps=(r.steps||[]).filter(s=>s.stage===stage.id);
            return (
              <div key={stage.id} style={{border:`1px solid ${BDR}`,borderRadius:10,overflow:"hidden"}}>
                <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"8px 14px",background:`${stage.color}11`,borderBottom:`1px solid ${BDR}`}}>
                  <span style={{fontSize:12,fontWeight:700,color:stage.color}}>{stage.icon} {lang==="en"&&stage.label_en?stage.label_en:stage.label}</span>
                  <button style={{...g.btnI,fontSize:10,padding:"4px 10px"}} onClick={()=>addStep(stage.id)}><i className="ti ti-plus" style={{fontSize:11}}/>{t("addStep",lang)}</button>
                </div>
                {stageSteps.length===0&&<div style={{padding:"12px 14px",fontSize:11,color:TEXT2,fontStyle:"italic"}}>{t("noStepsYet",lang)}</div>}
                {stageSteps.map((step,i)=>(
                  <div key={step.id} style={{display:"flex",gap:8,alignItems:"flex-start",padding:"8px 14px",borderBottom:`1px solid ${BDR}`}}>
                    <div style={{width:22,height:22,borderRadius:"50%",background:`${stage.color}22`,color:stage.color,display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,fontWeight:700,flexShrink:0,marginTop:4}}>{i+1}</div>
                    <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
                      <textarea style={{background:SURF,border:"1px solid #D1D1D6",borderRadius:10,padding:"7px 10px",color:TEXT,fontSize:12,outline:"none",fontFamily:"inherit",resize:"vertical",minHeight:34}} placeholder={t("stepEsPlaceholder",lang)} value={step.text} onChange={e=>upStep(step.id,"text",e.target.value)}/>
                      <textarea style={{background:SURF,border:"1px solid #D1D1D6",borderRadius:10,padding:"7px 10px",color:TEXT2,fontSize:12,outline:"none",fontFamily:"inherit",resize:"vertical",minHeight:34}} placeholder={t("stepEnPlaceholder",lang)} value={step.text_en||""} onChange={e=>upStep(step.id,"text_en",e.target.value)}/>
                    </div>
                    <input style={{...g.inp,width:70,flexShrink:0}} placeholder="min" value={step.time} onChange={e=>upStep(step.id,"time",e.target.value)}/>
                    <button style={{...g.btnD,padding:"6px 9px",flexShrink:0}} onClick={()=>rmStep(step.id)}><i className="ti ti-trash"/></button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>}

        {activeTab==="allergens"&&<div style={{display:"flex",flexDirection:"column",gap:12}}>
          <div style={{fontSize:11,color:TEXT2}}>{t("selectAllergens",lang)}</div>
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:8}}>
            {ALLERGENS.map(a=>{
              const active=(r.allergens||[]).includes(a.id);
              return (
                <div key={a.id} style={{display:"flex",alignItems:"center",gap:8,padding:"10px 12px",borderRadius:10,cursor:"pointer",border:`2px solid ${active?"#C42B1C":BDR}`,background:active?"rgba(196,43,28,0.08)":SURF2,transition:"all 0.15s"}} onClick={()=>toggleAllergen(a.id)}>
                  <span style={{fontSize:18}}>{a.icon}</span>
                  <span style={{fontSize:12,fontWeight:active?700:400,color:active?"#C42B1C":TEXT}}>{lang==="en"&&a.label_en?a.label_en:a.label}</span>
                  {active&&<i className="ti ti-check" style={{marginLeft:"auto",color:"#C42B1C",fontSize:14}}/>}
                </div>
              );
            })}
          </div>
          {r.allergens&&r.allergens.length>0&&(
            <div style={{background:"rgba(196,43,28,0.06)",border:"1px solid rgba(196,43,28,0.2)",borderRadius:8,padding:"10px 14px",fontSize:11,color:"#C42B1C"}}>
              <i className="ti ti-alert-triangle" style={{marginRight:6}}/>
              {t("contains",lang)}: <strong>{r.allergens.map(id=>{const a=ALLERGENS.find(x=>x.id===id);return a?(lang==="en"&&a.label_en?a.label_en:a.label):id;}).join(", ")}</strong>
            </div>
          )}
        </div>}

        <div style={{display:"flex",gap:10}}>
          <button style={{...g.btnP,flex:1,justifyContent:"center"}} onClick={()=>onSave({...r,selling_price:cm==="margin"&&sug?sug.toFixed(2):r.selling_price})}><i className="ti ti-check"/>{t("saveRecipe",lang)}</button>
          {!isNew&&<button style={g.btnI} onClick={()=>askAndPrintRecipe(r,ingredients,lang,allRecipes,currency)}><i className="ti ti-file-download"/>{t("downloadPdf",lang)}</button>}
          <button style={g.btnS} onClick={onClose}>{t("cancel",lang)}</button>
        </div>
      </div>
    </div>
  );
}

// ─── INVOICES ────────────────────────────────────────────────────────────────
function MonthAccordion({group, lang, selectedInv, setSelectedInv, removeInvoice, g, t, ACCENT, BDR, SURF2}) {
  const { currency, viewOnly } = useApp();
  const [open, setOpen] = useState(() => !!selectedInv && group.invoices.some(i => i.id === selectedInv.id));
  useEffect(() => { if (selectedInv && group.invoices.some(i => i.id === selectedInv.id)) setOpen(true); }, [selectedInv?.id]);
  return (
    <div style={{borderBottom:`1px solid ${BDR}`}}>
      <div role="button" tabIndex={0} aria-expanded={open} onKeyDown={e=>{ if(e.key==="Enter"||e.key===" ") setOpen(v=>!v); }} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"0 16px",minHeight:48,cursor:"pointer",background:"transparent"}} onClick={()=>setOpen(v=>!v)}>
        <div style={{display:"flex",alignItems:"center",gap:10}}>
          <i className={`ti ${open?"ti-chevron-down":"ti-chevron-right"}`} aria-hidden="true" style={{fontSize:16,color:TEXT2}}/>
          <span style={{fontSize:15,fontWeight:600}}>{group.label}</span>
          <span style={{fontSize:11,color:TEXT2,background:SURF2,padding:"2px 8px",borderRadius:99}}>{group.invoices.length} {lang==="en"?"invoices":"facturas"}</span>
        </div>
        <span style={{fontSize:15,fontWeight:600,color:TEXT}}>{fmt(group.total,currency)}</span>
      </div>
      {open&&<div style={{borderTop:`1px solid ${BDR}`}}>
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
          <thead><tr>
            <th style={g.th}>{t("date",lang)}</th><th style={g.th}>{t("supplier",lang)}</th>
            <th style={g.th}>{t("items",lang)}</th><th style={g.th}>{t("totalCol",lang)}</th>
            <th style={g.th}>{t("actions",lang)}</th>
          </tr></thead>
          <tbody>{group.invoices.map(inv=>(
            <React.Fragment key={inv.id}>
              <tr id={`inv-row-${inv.id}`} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                <td style={g.td}>{inv.date}</td><td style={g.td}>{inv.supplier}</td>
                <td style={g.td}>{inv.items} {lang==="en"?"ing.":"ing."}</td>
                <td style={{...g.td,fontWeight:600}}>{inv.total}</td>
                <td style={g.td}>
                  <div style={{display:"flex",gap:5}}>
                    {inv.line_items&&inv.line_items.length>0&&(
                      <button style={g.btnI} onClick={()=>setSelectedInv(selectedInv?.id===inv.id?null:inv)}>
                        <i className="ti ti-eye" style={{fontSize:12}}/>{selectedInv?.id===inv.id?(lang==="en"?"Hide":"Ocultar"):(lang==="en"?"View":"Ver")}
                      </button>
                    )}
                    {!viewOnly&&<button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>removeInvoice(inv)} title={t("delete",lang)} aria-label={`${t("delete",lang)}: ${inv.supplier} ${inv.date}`}>
                      <i className="ti ti-trash" style={{fontSize:17}}/>
                    </button>}
                  </div>
                </td>
              </tr>
              {selectedInv?.id===inv.id&&inv.line_items&&inv.line_items.length>0&&(
                <tr><td colSpan={5} style={{padding:14,background:"rgba(200,49,43,0.02)"}}>
                  <div style={{fontSize:13,fontWeight:600,marginBottom:10,color:TEXT}}>{inv.supplier} · {inv.date}</div>
                  <div style={{overflowX:"auto"}}>
                    <table style={{width:"100%",borderCollapse:"collapse",fontSize:11}}>
                      <thead><tr>
                        <th style={g.th}>{t("ingredient",lang)}</th><th style={g.th}>{t("qty",lang)}</th>
                        <th style={g.th}>{t("unit",lang)}</th><th style={g.th}>{lang==="en"?"Pack size":"Tamaño"}</th>
                        <th style={g.th}>{t("unitPrice",lang)}</th><th style={g.th}>{t("totalCol",lang)}</th>
                      </tr></thead>
                      <tbody>
                        {inv.line_items.map((item,i)=>(
                          <tr key={i} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                            <td style={{...g.td,fontWeight:500}}>{item.name}</td>
                            <td style={g.td}>{item.qty}</td>
                            <td style={g.td}><span style={g.badge("gray")}>{item.unit_purchase||item.unit}</span></td>
                            <td style={g.td}>{item.pack_size?`${item.pack_size} ${item.unit_use}`:"—"}</td>
                            <td style={g.td}>{fmt(parseFloat(item.unit_price||0),currency)}</td>
                            <td style={{...g.td,fontWeight:600}}>{fmt(parseFloat(item.total||0),currency)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </td></tr>
              )}
            </React.Fragment>
          ))}</tbody>
        </table>
      </div>}
    </div>
  );
}

function Invoices() {
  const { invoices, setInvoices, ingredients, setIngredients, lang, currency, unitSystem, currentUser, plan, setPage, setSettingsTab, viewOnly } = useApp();
  const [activeTab, setActiveTab] = useState("upload");
  // Básico plan: AI scans used this calendar month (null = not counted / no limit).
  const limited = plan === "starter";
  const [scansUsed, setScansUsed] = useState(null);
  useEffect(() => {
    if (!limited || !currentUser?.restaurant_id) { setScansUsed(null); return; }
    let alive = true;
    countScansThisMonth(currentUser.restaurant_id).then(n => { if (alive) setScansUsed(n); });
    return () => { alive = false; };
  }, [limited, currentUser?.restaurant_id]);
  const atScanLimit = limited && scansUsed !== null && scansUsed >= BASIC_SCAN_LIMIT;
  const scanLimitText = lang==="en"
    ? `You used your ${BASIC_SCAN_LIMIT} AI scans for this month. You can still type invoices in Manual entry, or move to Premium to scan without a limit.`
    : `Ya usaste tus ${BASIC_SCAN_LIMIT} escaneos con IA de este mes. Puedes escribir la factura en Entrada manual, o pasar a Premium para escanear sin límite.`;
  const [drag,setDrag]=useState(false);
  const [file,setFile]=useState(null);
  const [prev,setPrev]=useState(null);
  const [st,setSt]=useState("idle");
  const [pct,setPct]=useState(0);
  const [msg,setMsg]=useState("");
  const [ext,setExt]=useState([]);
  const [selectedInv, setSelectedInv] = useState(null);
  const { openInvoiceId, setOpenInvoiceId } = useApp();
  useEffect(() => {
    if (!openInvoiceId) return;
    const inv = invoices.find(x => x.id === openInvoiceId);
    setOpenInvoiceId(null);
    if (!inv) return;
    setSelectedInv(inv);
    setTimeout(() => document.getElementById("inv-row-" + inv.id)?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
  }, [openInvoiceId]);
  const ref=useRef();
  const _du = defaultUnits(unitSystem);
  const blankItem = {id:Date.now(),name:"",category:"otros",qty:"",unit_purchase:_du.unit_purchase,unit_use:_du.unit_use,pack_size:"",unit_price:"",total:"",supplier:"",grouped:false};
  const [manualSupplier, setManualSupplier] = useState("");
  const [manualDate, setManualDate] = useState(new Date().toISOString().split("T")[0]);
  const [manualItems, setManualItems] = useState([{...blankItem, id:Date.now()}]);
  const addManualItem = () => setManualItems(p=>[...p,{...blankItem,id:Date.now()+Math.random()}]);
  const updManual = (id,k,v) => setManualItems(p=>p.map(i=>i.id===id?{...i,[k]:v}:i));
  const rmManual = (id) => setManualItems(p=>p.filter(i=>i.id!==id));

  const PROMPT=`Analiza esta factura de restaurante/supermercado. Extrae TODOS los productos alimenticios, y también el empaque y los desechables que se usan para servir o para llevar (contenedores, vasos, tapas, popotes, servilletas, cubiertos desechables, bolsas para llevar, papel aluminio, papel para envolver). NO incluyas productos de limpieza ni químicos.\n\nREGLAS IMPORTANTES:\n- "qty": cantidad de empaques/unidades compradas (ej: 2 cases, 4 bags)\n- "unit": unidad de compra del empaque (case, bag, box, lb, oz, ct, etc)\n- "pack_size": peso o volumen DENTRO de cada empaque en la unidad base (ej: si es "2 cases of 40lb" → pack_size: 40). Si no aplica o no se menciona, pon null.\n- "pack_unit": unidad de pack_size (ej: "2 cases of 40lb" → pack_unit: "lb"). Usa una de las unidades normalizadas de abajo; null si pack_size es null.\n- "unit_price": precio por unidad/empaque\n- "total": total de esa línea\n- "category": categoría del ingrediente. USA EXACTAMENTE uno de estos valores: carnes, lacteos, vegetales, panaderia, condimentos, aceites, empaque, otros\n  * carnes = carnes, aves, mariscos, proteínas, embutidos\n  * lacteos = queso, leche, crema, mantequilla, yogur, huevos\n  * vegetales = verduras, frutas, hongos, hierbas frescas\n  * panaderia = pan, tortillas, harinas, arroz, pasta, granos\n  * condimentos = salsas, especias, aderezos, vinagres, azúcar, sal\n  * aceites = aceites, mantecas, grasas, líquidos de cocina\n  * empaque = contenedores, vasos, tapas, popotes, servilletas, cubiertos desechables, bolsas, aluminio, papel para envolver\n  * otros = cualquier cosa que no encaje en las anteriores\n- Agrupa productos duplicados sumando cantidades (grouped:true)\n- Detecta proveedor y fecha si aparecen\n\nResponde SOLO JSON sin markdown ni texto extra:\n{"supplier":"...","date":"YYYY-MM-DD","items":[{"name":"...","qty":1.0,"unit":"lb","unit_price":0.0,"total":0.0,"grouped":false,"pack_size":null,"pack_unit":null,"category":"otros"}]}\n\nNormaliza unit a uno de estos: lb, oz, kg, g, L, ml, fl oz, gal, cup, tbsp, tsp, ct, box, bag, bunch, can, bottle, block, case`;

  function hFile(f){if(!f)return;setFile(f);setSt("idle");setExt([]);setMsg("");if(f.type.startsWith("image/")){const r=new FileReader();r.onload=e=>setPrev(e.target.result);r.readAsDataURL(f);}else setPrev(null);}

  async function process(){
    if(!file)return;
    if(READ_ONLY||VIEW_ONLY){setMsg(blockText(lang));return;}
    const rid=currentUser?.restaurant_id;
    if(limited){const n=await countScansThisMonth(rid);if(n!==null){setScansUsed(n);if(n>=BASIC_SCAN_LIMIT){setMsg(scanLimitText);return;}}}
    setSt("processing");setPct(10);setMsg(lang==="en"?"Reading file...":"Leyendo archivo...");
    try{
      const b64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result.split(",")[1]);r.onerror=rej;r.readAsDataURL(file)});
      setPct(40);setMsg(lang==="en"?"AI is analyzing your invoice...":"La IA está analizando tu factura...");
      const content=file.type.startsWith("image/")?[{type:"image",source:{type:"base64",media_type:file.type,data:b64}},{type:"text",text:PROMPT}]:[{type:"document",source:{type:"base64",media_type:"application/pdf",data:b64}},{type:"text",text:PROMPT}];
      const {data:{session}}=await supabase.auth.getSession(); // the Worker only serves signed-in ChefCost users
      const res=await fetch("https://chefcost-proxy.patty-hustlellc.workers.dev",{method:"POST",headers:{"Content-Type":"application/json",...(session?.access_token?{Authorization:`Bearer ${session.access_token}`}:{})},body:JSON.stringify({model:"claude-sonnet-4-6",max_tokens:4000,messages:[{role:"user",content}]})});
      const data=await res.json();
      if(res.status===401){setSt("idle");setMsg(lang==="en"?"Your session expired. Sign out and sign in again to scan invoices.":"Tu sesión venció. Cierra sesión y vuelve a entrar para escanear facturas.");return;}
      if(!res.ok){setSt("idle");setMsg(`Error API: ${data.error?.message||JSON.stringify(data)}`);return;}
      setPct(80);setMsg(lang==="en"?"Processing...":"Procesando...");
      const text=data.content?.map(b=>b.text||"").join("")||"";
      let jsonText = text.replace(/```json|```/g,"").trim();
      const firstBrace = jsonText.indexOf("{");
      const lastBrace = jsonText.lastIndexOf("}");
      if (firstBrace !== -1 && lastBrace !== -1) jsonText = jsonText.substring(firstBrace, lastBrace + 1);
      const parsed=JSON.parse(jsonText);
      // Count the scan only once the AI has answered. If the counter table is missing, nothing breaks.
      supabase.from("ai_scans").insert({restaurant_id:rid,created_by:currentUser?.name||null}).then(({error})=>{if(!error)setScansUsed(n=>n===null?n:n+1);});
      setPct(100);setMsg(lang==="en"?"Done!":"¡Listo!");
      setExt((parsed.items||[]).map((item,i)=>({...item,id:i,supplier:parsed.supplier||"Desconocido",date:parsed.date||new Date().toISOString().split("T")[0],unit_purchase:item.unit||"ct",unit_use:(item.pack_size&&[...UNITS_EN,...UNITS_ES].includes(item.pack_unit))?item.pack_unit:(item.unit||"ct"),pack_size:item.pack_size||null})));
      setSt("review");
    }catch(e){setSt("idle");setMsg(`Error: ${e.message||e}`);}
  }

  async function confirmInvoice(itemsToConfirm, supplierName, invoiceDate){
    const rid = currentUser?.restaurant_id;
    const supplier = supplierName || itemsToConfirm[0]?.supplier || "Desconocido";
    const total = fmt(itemsToConfirm.reduce((s,i)=>s+(parseFloat(i.total)||0),0), currency);
    const { data: invData, error: invError } = await supabase.from("invoices").insert({
      date: fixDate(invoiceDate || itemsToConfirm[0]?.date || new Date().toISOString().split("T")[0]),
      supplier, items: itemsToConfirm.length, total, line_items: itemsToConfirm, restaurant_id: rid,
    }).select().single();
    if (invError) { alert("Error guardando factura: "+invError.message); return; }
    setInvoices(p=>[invData, ...p].sort((a,b)=>new Date(b.date)-new Date(a.date)));
    const updatedIngredients=[...ingredients];
    const skipped=[];
    for (const item of itemsToConfirm) {
      const ex=updatedIngredients.find(i=>i.name.toLowerCase()===item.name.toLowerCase());
      if (ex) {
        const plan = invoiceUpdatePlan(item, ex);
        if (!plan.ok) { skipped.push(ex.name); continue; }
        let hist = [];
        try { hist = JSON.parse(ex.price_history || "[]"); } catch(e) { hist = []; }
        if (!Array.isArray(hist)) hist = [];
        const oldP = parseFloat(ex.price) || 0;
        if (oldP > 0 && Math.abs(oldP - plan.price) > 1e-9) hist = [...hist, { date: new Date().toISOString().slice(0,10), price: oldP, src: "inv", inv: invData.id, sup: supplier, invDate: invData.date }].slice(-12);
        const updateFields = { prev_price:ex.price, price:plan.price, ...(plan.pack_size != null ? { pack_size:plan.pack_size } : {}), price_history: JSON.stringify(hist) };
        const res = await saveIngredientRow("update", updateFields, ex.id);
        if (!res.error) {
          const kept = res.dropped.includes("price_history") ? (({ price_history, ...rest }) => rest)(updateFields) : updateFields;
          const idx = updatedIngredients.findIndex(i=>i.id===ex.id);
          updatedIngredients[idx] = { ...ex, ...kept };
        }
      } else {
        const insertFields = { name:item.name, category:item.category||"otros", supplier:item.supplier||supplier, unit_purchase:item.unit_purchase, unit_use:item.unit_use, price:parseFloat(item.unit_price)||0, prev_price:parseFloat(item.unit_price)||0, pack_size:item.pack_size?parseFloat(item.pack_size):null, restaurant_id: rid };
        const { data, error } = await supabase.from("ingredients").insert(insertFields).select().single();
        if (!error && data) updatedIngredients.push(data);
      }
    }
    setIngredients(updatedIngredients);
    if (skipped.length) alert(lang==="en"
      ? `Invoice saved. These ingredients were NOT updated because the invoice unit can't be converted to the unit you use for them: ${skipped.join(", ")}. Update their price in Ingredients.`
      : `Factura guardada. Estos ingredientes NO se actualizaron porque la unidad de la factura no se puede convertir a la que usas para ellos: ${skipped.join(", ")}. Actualiza su precio en Ingredientes.`);
    setSt("saved"); setFile(null); setPrev(null); setExt([]);
    setManualItems([{...blankItem, id:Date.now()}]); setManualSupplier(""); setManualDate(new Date().toISOString().split("T")[0]);
  }

  const upd=(id,k,v)=>setExt(p=>p.map(i=>i.id===id?{...i,[k]:v}:i));
  const sortedInvoices = [...invoices].sort((a,b)=>new Date(b.date)-new Date(a.date));

  function fixDate(dateStr) {
    if (!dateStr) return new Date().toISOString().split("T")[0];
    // If already in YYYY-MM-DD format with 4-digit year, validate it
    const match4 = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match4) {
      const year = parseInt(match4[1]);
      // If year looks wrong (before 2020 or too far future), use current year
      if (year < 2020 || year > 2030) {
        const now = new Date();
        return `${now.getFullYear()}-${match4[2]}-${match4[3]}`;
      }
      return dateStr;
    }
    // Try to parse other formats
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return new Date().toISOString().split("T")[0];
    const year = d.getFullYear();
    if (year < 2020 || year > 2030) {
      const now = new Date();
      return `${now.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
    }
    return d.toISOString().split("T")[0];
  }

  async function removeInvoice(inv) {
    if (!window.confirm(lang==="en"?`Delete invoice from ${inv.supplier} (${inv.date})?`:`¿Eliminar factura de ${inv.supplier} (${inv.date})?`)) return;
    // Delete invoice record
    const { error } = await supabase.from("invoices").delete().eq("id", inv.id);
    if (error) { alert("Error eliminando factura: "+error.message); return; }
    setInvoices(p=>p.filter(i=>i.id!==inv.id));
    if (selectedInv?.id===inv.id) setSelectedInv(null);
  }

  return (
    <div style={{padding:20,display:"flex",flexDirection:"column",gap:16}}>
      {!viewOnly&&<div style={{display:"flex",gap:4,background:SURF2,borderRadius:10,padding:4,width:"fit-content"}}>
        {[["upload",lang==="en"?"Scan invoice":"Escanear factura"],["manual",lang==="en"?"Manual entry":"Entrada manual"]].map(([id,label])=>(
          <button key={id} style={{background:activeTab===id?SURF:"transparent",color:activeTab===id?TEXT:TEXT2,border:"none",borderRadius:8,padding:"8px 16px",fontSize:12,fontWeight:activeTab===id?600:400,cursor:"pointer"}} onClick={()=>{setActiveTab(id);setSt("idle");setFile(null);setPrev(null);setExt([]);setMsg("");}}>
            {label}
          </button>
        ))}
      </div>}

      {!viewOnly&&activeTab==="upload"&&<>
        {st!=="review"&&st!=="saved"&&<>
          <div style={{border:`2px dashed ${drag?ACCENT:BDR}`,borderRadius:12,padding:"36px 20px",textAlign:"center",cursor:"pointer",background:drag?"rgba(200,49,43,0.03)":SURF,display:"flex",flexDirection:"column",alignItems:"center",gap:10}}
            onDragOver={e=>{e.preventDefault();setDrag(true);}} onDragLeave={()=>setDrag(false)} onDrop={e=>{e.preventDefault();setDrag(false);hFile(e.dataTransfer.files[0]);}} onClick={()=>ref.current.click()}>
            <input ref={ref} type="file" accept="image/*,.pdf" style={{display:"none"}} onChange={e=>hFile(e.target.files[0])}/>
            <i className="ti ti-cloud-upload" style={{fontSize:40,color:ACCENT,opacity:0.8}}/>
            <div style={{fontSize:14,fontWeight:600}}>{file?file.name:t("dropHere",lang)}</div>
            <div style={{fontSize:12,color:TEXT2}}>{t("photoOrPdf",lang)}</div>
            {!file&&<div style={{display:"flex",gap:8}}><span style={g.badge("gray")}><i className="ti ti-camera" aria-hidden="true"/>{lang==="en"?"Photo":"Foto"}</span><span style={g.badge("gray")}><i className="ti ti-file-type-pdf" aria-hidden="true"/>PDF</span></div>}
          </div>
          {limited&&scansUsed!==null&&(atScanLimit
            ? <div role="status" style={{background:WARN_BG,border:`1px solid ${WARN_BDR}`,borderRadius:12,padding:"12px 14px",display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
                <i className="ti ti-lock" aria-hidden="true" style={{fontSize:20,color:WARN_ICO,flexShrink:0}}/>
                <div style={{flex:"1 1 220px",fontSize:13,color:TEXT,lineHeight:1.4}}>{scanLimitText}</div>
                <button style={g.btnS} onClick={()=>{setActiveTab("manual");setMsg("");}}>{lang==="en"?"Manual entry":"Entrada manual"}</button>
                {currentUser?.role==="admin"&&<button style={g.btnP} onClick={()=>{setSettingsTab("billing");setPage("settings");}}>{lang==="en"?"See plans":"Ver planes"}</button>}
              </div>
            : <div style={{fontSize:13,color:TEXT2}}><i className="ti ti-robot" aria-hidden="true" style={{marginRight:6}}/>{lang==="en"
                ? `AI scans this month: ${scansUsed} of ${BASIC_SCAN_LIMIT} (Basic plan)`
                : `Escaneos con IA este mes: ${scansUsed} de ${BASIC_SCAN_LIMIT} (plan Básico)`}</div>)}
          {prev&&<div style={g.card}><div style={{padding:14,textAlign:"center"}}><img src={prev} alt="Invoice" style={{maxWidth:"100%",maxHeight:200,borderRadius:8,objectFit:"contain"}}/></div></div>}
          {file&&st!=="processing"&&<div style={{display:"flex",gap:10}}>
            <button style={g.btnP} onClick={process} disabled={atScanLimit}><i className="ti ti-robot"/>{t("analyzeAI",lang)}</button>
            <button style={g.btnS} onClick={()=>{setFile(null);setPrev(null);setMsg("");}}>{t("cancel",lang)}</button>
          </div>}
          {st==="processing"&&<div style={{...g.card,padding:18}}>
            <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:12}}>
              <div style={{width:18,height:18,border:`2px solid ${BDR}`,borderTop:`2px solid ${ACCENT}`,borderRadius:"50%",animation:"spin 0.8s linear infinite"}}/>
              <span style={{fontSize:12,color:TEXT2}}>{msg}</span>
            </div>
            <div style={{background:SURF2,borderRadius:99,height:3}}><div style={{height:3,width:`${pct}%`,background:ACCENT,borderRadius:99,transition:"width 0.4s"}}/></div>
          </div>}
          {msg&&st==="idle"&&<div style={{fontSize:12,color:"#C42B1C",padding:"8px 12px",background:"rgba(196,43,28,0.08)",borderRadius:8}}>{msg}</div>}
        </>}
        {st==="review"&&<div style={g.card}>
          <div style={{padding:"11px 16px",borderBottom:`1px solid ${BDR}`,background:SURF2,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontSize:12,fontWeight:600}}><i className="ti ti-check" style={{marginRight:6,color:ACCENT}}/>{t("reviewItems",lang)} — {ext.length} {t("items",lang)}</span>
            <span style={g.badge("info")}>{ext[0]?.supplier}</span>
          </div>
          <div style={{padding:"8px 14px",borderBottom:`1px solid ${BDR}`,background:"rgba(200,49,43,0.03)",fontSize:11,color:ACCENT}}>
            <i className="ti ti-info-circle" style={{marginRight:6}}/>{t("willBeAdded",lang)}
          </div>
          <div style={{overflowX:"auto"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
              <thead><tr>
                <th style={g.th}>{t("ingredient",lang)}</th><th style={g.th}>{t("category",lang)}</th>
                <th style={g.th}>{t("qty",lang)}</th><th style={g.th}>{t("unitPurchase",lang)}</th>
                <th style={g.th}>{t("unitUse",lang)}</th>
                <th style={g.th}>{lang==="en"?"Pack size":"Tamaño empaque"}</th>
                <th style={g.th}>{t("unitPrice",lang)}</th><th style={g.th}>{lang==="en"?"$/base unit":"$/unidad base"}</th>
                <th style={g.th}>{t("totalCol",lang)}</th><th style={g.th}>{t("action",lang)}</th>
              </tr></thead>
              <tbody>
                {ext.map(item=>{
                  const packSize=parseFloat(item.pack_size)||0;
                  const unitPrice=parseFloat(item.unit_price)||0;
                  const costPerBase=packSize>0?(unitPrice/packSize).toFixed(3):null;
                  return (
                    <tr key={item.id}>
                      <td style={g.td}><input style={{...g.inp,width:130}} value={item.name} onChange={e=>upd(item.id,"name",e.target.value)}/>{item.grouped&&<span style={{fontSize:9,background:"rgba(200,49,43,0.08)",color:ACCENT,padding:"1px 5px",borderRadius:99,marginLeft:5,fontWeight:700}}>{t("grouped",lang)}</span>}<InvoiceMatchNote item={item} ingredients={ingredients} lang={lang} currency={currency}/></td>
                      <td style={g.td}><select style={{...g.sel,width:100}} value={item.category||"otros"} onChange={e=>upd(item.id,"category",e.target.value)}>{CAT_ING.map(c=><option key={c.id} value={c.id}>{lang==="en"?c.label_en:c.label}</option>)}</select></td>
                      <td style={g.td}><input style={{...g.inp,width:55}} type="text" inputMode="decimal" value={item.qty} onChange={e=>upd(item.id,"qty",e.target.value)}/></td>
                      <td style={g.td}><select style={{...g.sel,width:78}} value={item.unit_purchase} onChange={e=>upd(item.id,"unit_purchase",e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select></td>
                      <td style={g.td}><select style={{...g.sel,width:78}} value={item.unit_use} onChange={e=>upd(item.id,"unit_use",e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select></td>
                      <td style={g.td}><div style={{display:"flex",alignItems:"center",gap:4}}><input style={{...g.inp,width:55}} type="text" inputMode="decimal" placeholder="0" value={item.pack_size||""} onChange={e=>upd(item.id,"pack_size",e.target.value)}/><span style={{fontSize:10,color:TEXT2}}>{item.unit_use}</span></div></td>
                      <td style={g.td}><input style={{...g.inp,width:65}} type="text" inputMode="decimal" value={item.unit_price} onChange={e=>upd(item.id,"unit_price",e.target.value)}/></td>
                      <td style={g.td}>{costPerBase?<span style={{color:ACCENT,fontWeight:700}}>{currency}{costPerBase}</span>:<span style={{color:TEXT2,fontSize:10}}>{lang==="en"?"Add pack size":"Agrega tamaño"}</span>}</td>
                      <td style={{...g.td,fontWeight:600}}>{fmt(parseFloat(item.total||0),currency)}</td>
                      <td style={g.td}><button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>setExt(p=>p.filter(i=>i.id!==item.id))} title={t("delete",lang)} aria-label={`${t("delete",lang)}: ${item.name||""}`}><i className="ti ti-trash" style={{fontSize:17}}/></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{padding:"12px 16px",borderTop:`1px solid ${BDR}`,display:"flex",gap:10}}>
            <button style={g.btnP} onClick={()=>confirmInvoice(ext,ext[0]?.supplier,ext[0]?.date)}><i className="ti ti-check"/>{t("confirmSave",lang)} {ext.length} {t("totalIngredients",lang).toLowerCase()}</button>
            <button style={g.btnS} onClick={()=>{setSt("idle");setExt([]);setFile(null);setPrev(null);}}>{t("cancel",lang)}</button>
          </div>
        </div>}
        {st==="saved"&&<div style={{...g.card,padding:32,textAlign:"center"}}>
          <i className="ti ti-circle-check" style={{fontSize:48,color:ACCENT,display:"block",marginBottom:12}}/>
          <div style={{fontSize:15,fontWeight:700,marginBottom:6}}>{t("savedInvoice",lang)}</div>
          <div style={{fontSize:12,color:TEXT2,marginBottom:20}}>{t("ingredientsUpdated",lang)}</div>
          <button style={g.btnP} onClick={()=>setSt("idle")}><i className="ti ti-plus"/>{t("uploadAnother",lang)}</button>
        </div>}
      </>}

      {!viewOnly&&activeTab==="manual"&&<div style={{display:"flex",flexDirection:"column",gap:12}}>
        <div style={{...g.card,padding:16,display:"flex",flexDirection:"column",gap:12}}>
          <div style={{fontSize:13,fontWeight:700}}>{lang==="en"?"Invoice details":"Datos de la factura"}</div>
          <div style={{display:"flex",gap:10}}>
            <div style={{flex:2,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("supplier",lang)}</label><input style={g.inp} placeholder={lang==="en"?"Supplier name":"Nombre del proveedor"} value={manualSupplier} onChange={e=>setManualSupplier(e.target.value)}/></div>
            <div style={{flex:1,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("date",lang)}</label><input style={g.inp} type="date" value={manualDate} onChange={e=>setManualDate(e.target.value)}/></div>
          </div>
        </div>
        <div style={g.card}>
          <div style={{padding:"11px 16px",borderBottom:`1px solid ${BDR}`,background:SURF2,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontSize:12,fontWeight:600}}>{lang==="en"?"Ingredients":"Ingredientes"} ({manualItems.length})</span>
            <button style={g.btnP} onClick={addManualItem}><i className="ti ti-plus"/>{t("add",lang)}</button>
          </div>
          <div style={{overflowX:"auto"}}>
            <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
              <thead><tr>
                <th style={g.th}>{t("ingredient",lang)}</th><th style={g.th}>{t("category",lang)}</th>
                <th style={g.th}>{t("qty",lang)}</th><th style={g.th}>{t("unitPurchase",lang)}</th>
                <th style={g.th}>{t("unitUse",lang)}</th>
                <th style={g.th}>{lang==="en"?"Pack size":"Tamaño empaque"}</th>
                <th style={g.th}>{t("unitPrice",lang)}</th><th style={g.th}>{t("totalCol",lang)}</th>
                <th style={g.th}></th>
              </tr></thead>
              <tbody>
                {manualItems.map(item=>{
                  const total=(parseFloat(item.qty)||0)*(parseFloat(item.unit_price)||0);
                  return (
                    <tr key={item.id}>
                      <td style={g.td}><input style={{...g.inp,width:130}} placeholder={lang==="en"?"Item name":"Nombre"} value={item.name} onChange={e=>updManual(item.id,"name",e.target.value)}/><InvoiceMatchNote item={item} ingredients={ingredients} lang={lang} currency={currency}/></td>
                      <td style={g.td}><select style={{...g.sel,width:100}} value={item.category} onChange={e=>updManual(item.id,"category",e.target.value)}>{CAT_ING.map(c=><option key={c.id} value={c.id}>{lang==="en"?c.label_en:c.label}</option>)}</select></td>
                      <td style={g.td}><input style={{...g.inp,width:55}} type="text" inputMode="decimal" placeholder="0" value={item.qty} onChange={e=>updManual(item.id,"qty",e.target.value)}/></td>
                      <td style={g.td}><select style={{...g.sel,width:78}} value={item.unit_purchase} onChange={e=>updManual(item.id,"unit_purchase",e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select></td>
                      <td style={g.td}><select style={{...g.sel,width:78}} value={item.unit_use} onChange={e=>updManual(item.id,"unit_use",e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select></td>
                      <td style={g.td}><div style={{display:"flex",alignItems:"center",gap:4}}><input style={{...g.inp,width:55}} type="text" inputMode="decimal" placeholder="0" value={item.pack_size||""} onChange={e=>updManual(item.id,"pack_size",e.target.value)}/><span style={{fontSize:10,color:TEXT2}}>{item.unit_use}</span></div></td>
                      <td style={g.td}><input style={{...g.inp,width:65}} type="text" inputMode="decimal" placeholder="0.00" value={item.unit_price} onChange={e=>updManual(item.id,"unit_price",e.target.value)}/></td>
                      <td style={{...g.td,color:ACCENT,fontWeight:700}}>{fmt(total,currency)}</td>
                      <td style={g.td}><button style={g.btnD} onClick={()=>rmManual(item.id)}><i className="ti ti-trash"/></button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{padding:"12px 16px",borderTop:`1px solid ${BDR}`,display:"flex",justifyContent:"space-between",alignItems:"center"}}>
            <span style={{fontSize:12,color:ACCENT,fontWeight:700}}>{lang==="en"?"Est. total:":"Total est.:"} {fmt(manualItems.reduce((s,i)=>s+(parseFloat(i.qty)||0)*(parseFloat(i.unit_price)||0),0),currency)}</span>
            <button style={g.btnP} onClick={async()=>{
              const prepared=manualItems.filter(i=>i.name.trim()).map(i=>({...i,supplier:manualSupplier,date:manualDate,unit_price:parseFloat(i.unit_price)||0,total:(parseFloat(i.qty)||0)*(parseFloat(i.unit_price)||0)}));
              if(prepared.length===0){alert(lang==="en"?"Add at least one ingredient":"Agrega al menos un ingrediente");return;}
              await confirmInvoice(prepared,manualSupplier,manualDate);
            }}><i className="ti ti-check"/>{t("confirmSave",lang)}</button>
          </div>
        </div>
      </div>}

      <div style={g.card}>
        <div style={{padding:"14px 16px 12px",borderBottom:`1px solid ${BDR}`,background:SURF,fontSize:16,fontWeight:600,display:"flex",alignItems:"center",gap:8}}><i className="ti ti-history" aria-hidden="true" style={{fontSize:18,color:ACCENT}}/>{t("previousInvoices",lang)}</div>
        {(()=>{
          // Group invoices by month
          const MONTHS_ES=["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];
          const MONTHS_EN=["January","February","March","April","May","June","July","August","September","October","November","December"];
          const groups={};
          sortedInvoices.forEach(inv=>{
            const d=new Date(inv.date+"T00:00:00");
            const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
            const label=`${lang==="en"?MONTHS_EN[d.getMonth()]:MONTHS_ES[d.getMonth()]} ${d.getFullYear()}`;
            if(!groups[key]) groups[key]={label,invoices:[],total:0};
            groups[key].invoices.push(inv);
            groups[key].total+=parseFloat((inv.total||"$0").replace("$",""))||0;
          });
          return Object.entries(groups).sort((a,b)=>b[0].localeCompare(a[0])).map(([key,group])=>(
            <MonthAccordion key={key} group={group} lang={lang} selectedInv={selectedInv} setSelectedInv={setSelectedInv} removeInvoice={removeInvoice} g={g} t={t} ACCENT={ACCENT} BDR={BDR} SURF2={SURF2}/>
          ));
        })()}
        {sortedInvoices.length===0&&<div style={{padding:20,textAlign:"center",fontSize:12,color:TEXT2}}>{lang==="en"?"No invoices yet":"Sin facturas todavía"}</div>}
      </div>
    </div>
  );
}


// Next inventory date (app_settings.inventory_date). The Dashboard shows a countdown banner from it.
function InventoryDateCard() {
  const { inventoryDate, setInventoryDate, currentUser, lang } = useApp();
  const es = lang === "es";
  const canEditInv = currentUser?.role === "admin" || currentUser?.permissions?.inventory === "edit";
  async function save(val) {
    setInventoryDate(val);
    const rid = currentUser?.restaurant_id;
    const { error } = await supabase.from("app_settings").update({ inventory_date: val || null }).eq("restaurant_id", rid);
    if (error) console.error("Error guardando fecha de inventario:", error.message);
  }
  let status, color = TEXT2;
  if (inventoryDate) {
    const today = new Date(); today.setHours(0,0,0,0);
    const days = Math.round((new Date(inventoryDate + "T00:00:00") - today) / 86400000);
    if (days < 0)       { status = es ? "Esta fecha ya pasó. Programa la próxima." : "This date has passed. Set the next one."; color = FC_ERR; }
    else if (days === 0){ status = es ? "Hoy toca inventario." : "Inventory count is today."; color = ACCENT; }
    else                { status = es ? `Faltan ${days} día${days===1?"":"s"}.` : `In ${days} day${days===1?"":"s"}.`; color = days <= 3 ? FC_WARN : TEXT2; }
  } else {
    status = es ? "Elige una fecha y el Dashboard te mostrará cuántos días faltan." : "Pick a date and the Dashboard will count down to it.";
  }
  return (
    <div style={{ background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"12px 16px", display:"flex", alignItems:"center", gap:12, flexWrap:"wrap" }}>
      <span aria-hidden="true" style={{ width:36, height:36, borderRadius:8, background:"rgba(200,49,43,0.10)", display:"flex", alignItems:"center", justifyContent:"center", flexShrink:0 }}>
        <i className="ti ti-calendar-event" style={{ color:ACCENT, fontSize:20 }}/>
      </span>
      <div style={{ flex:"1 1 200px", minWidth:0 }}>
        <label htmlFor="invDate" style={{ fontSize:15, fontWeight:600, color:TEXT, display:"block" }}>{es ? "Próximo inventario" : "Next inventory count"}</label>
        <div role="status" style={{ fontSize:13, color, lineHeight:1.4 }}>{status}</div>
      </div>
      <div style={{ display:"flex", alignItems:"center", gap:6 }}>
        <input id="invDate" type="date" disabled={!canEditInv} style={{ ...g.inp, width:"auto", minWidth:150 }} value={inventoryDate || ""} onChange={e=>save(e.target.value)}/>
        {inventoryDate && canEditInv && (
          <button type="button" style={{ ...g.btnI, width:36, height:36, padding:0, justifyContent:"center" }} onClick={()=>save("")}
            aria-label={es ? "Quitar fecha" : "Clear date"} title={es ? "Quitar fecha" : "Clear date"}><i className="ti ti-x" style={{ fontSize:16 }}/></button>
        )}
      </div>
    </div>
  );
}

function Inventory() {
  const { ingredients, setIngredients, lang, currency, currentUser, viewOnly } = useApp();
  const isMobile = useIsMobile();
  const [mode,setMode]=useState("view");
  const [counts,setCounts]=useState({});
  const [saved,setSaved]=useState(null);
  const [history,setHistory]=useState([]); // [{date, totalVal}, ...] most recent first
  const [fCat,setFC]=useState("all");

  useEffect(() => {
    async function loadHistory() {
      const rid = currentUser?.restaurant_id;
      const { data, error } = await supabase.from("inventory_counts").select("*").eq("restaurant_id", rid).order("count_date", { ascending: false }).limit(10);
      if (!error && data && data.length > 0) {
        setHistory(data.map(d => ({ date: new Date(d.count_date).toLocaleDateString(), totalVal: d.total_value })));
        setSaved(data[0].counts);
        setMode("saved");
      }
    }
    loadHistory();
  }, []);

  function start(){const b={};ingredients.forEach(i=>{b[i.id]={sealed:"",loose:""}});setCounts(b);setMode("counting");}
  function upd(id,k,v){setCounts(p=>({...p,[id]:{...p[id],[k]:v}}));}
  async function save(){
    const snap={...counts};
    setSaved(snap);
    // Calculate total value of this count
    const newTotalVal=ingredients.reduce((s,ing)=>{
      const c=snap[ing.id];
      if(!c) return s;
      const sealed=parseFloat(c.sealed)||0;
      const loose=parseFloat(c.loose)||0;
      const totUnits=(ing.pack_size?sealed*ing.pack_size:sealed)+loose;
      const unitCost=getCostPerBaseUnit(ing);
      return s+(totUnits*unitCost);
    },0);

    // Save count snapshot to Supabase
    const { error: countError } = await supabase.from("inventory_counts").insert({
      total_value: newTotalVal, counts: snap, restaurant_id: currentUser?.restaurant_id
    });
    if (countError) { alert("Error guardando conteo: "+countError.message); return; }
    setHistory(p=>[{date:new Date().toLocaleDateString(),totalVal:newTotalVal},...p]);

    setMode("saved");
  }
  const dc=mode==="saved"?saved:mode==="counting"?counts:null;
  function tot(ing,c){const s=parseFloat(c?.sealed)||0;const l=parseFloat(c?.loose)||0;return(ing.pack_size?s*ing.pack_size:s)+l;}
  function val(ing,c){return tot(ing,c)*getCostPerBaseUnit(ing);}
  const totalVal=ingredients.reduce((s,ing)=>{const c=dc?.[ing.id];return c?s+val(ing,c):s;},0);
  const prevVal=mode==="saved"?(history[1]?.totalVal??null):null;
  const valDiff=prevVal!==null?totalVal-prevVal:null;
  const valDiffPct=prevVal!==null&&prevVal>0?((valDiff/prevVal)*100):null;
  const filtered=fCat==="all"?ingredients:ingredients.filter(i=>i.category===fCat);
  const grouped=CAT_ING.map(c=>({...c,items:filtered.filter(i=>i.category===c.id)})).filter(c=>c.items.length>0);
  function exportInventory(){
    if(!dc) return;
    const rows=ingredients.map(ing=>{
      const c=dc[ing.id]||{sealed:"",loose:""};
      const totalUnits=tot(ing,c);
      const value=val(ing,c);
      return {
        [lang==="en"?"Ingredient":"Ingrediente"]: ing.name,
        [lang==="en"?"Category":"Categoría"]: ing.category,
        [lang==="en"?"Sealed packs":"Empaques cerrados"]: parseFloat(c.sealed)||0,
        [lang==="en"?"Loose units":"Sueltas"]: parseFloat(c.loose)||0,
        [lang==="en"?"Total units":"Total unidades"]: totalUnits,
        [lang==="en"?"Unit use":"Unidad uso"]: ing.unit_use,
        [`${currency}/${lang==="en"?"unit":"unidad"}`]: parseFloat(getCostPerBaseUnit(ing).toFixed(4)),
        [lang==="en"?"Value":"Valor"]: parseFloat(value.toFixed(2)),
      };
    });
    exportExcel(rows, lang==="en"?"Inventory":"Inventario", `ChefCost_Inventario_${new Date().toISOString().slice(0,10)}.xlsx`);
  }
  return (
    <div style={{padding:20,display:"flex",flexDirection:"column",gap:16}}>
      {mode!=="counting"&&<InventoryDateCard/>}
      <div style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"}}>
        {mode==="view"&&<><span style={{flex:1,fontSize:13,color:TEXT2}}>{saved?t("lastCountSaved",lang):t("noInventoryYet",lang)}</span>{!viewOnly&&<button style={g.btnP} onClick={start}><i className="ti ti-clipboard-list"/>{t("startCount",lang)}</button>}</>}
        {mode==="counting"&&<><span style={{flex:1,fontSize:13,color:ACCENT,fontWeight:600}}><i className="ti ti-clipboard-list" style={{marginRight:6}}/>{t("countInProgress",lang)}</span><button style={g.btnP} onClick={save}><i className="ti ti-device-floppy"/>{t("save",lang)}</button><button style={g.btnS} onClick={()=>{setCounts({});setMode("view");}}>{t("cancel",lang)}</button></>}
        {mode==="saved"&&<><span style={{flex:1,fontSize:13,color:FC_OK,fontWeight:600}}><i className="ti ti-circle-check" aria-hidden="true" style={{marginRight:4}}/>{lang==="en"?"Saved":"Guardado"} — {t("totalValue",lang)}: <strong>{fmt(totalVal,currency)}</strong></span><button style={g.btnS} onClick={exportInventory}><i className="ti ti-file-spreadsheet"/>{lang==="en"?"Export Excel":"Exportar Excel"}</button><button style={g.btnP} onClick={start}><i className="ti ti-refresh"/>{t("newCount",lang)}</button></>}
      </div>
      {mode==="saved"&&prevVal!==null&&(
        <div style={{background:SURF,border:`1px solid ${BDR}`,borderRadius:12,padding:"14px 20px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div style={{display:"flex",gap:28}}>
            <div><div style={{fontSize:10,color:TEXT2}}>{lang==="en"?"Previous count":"Conteo anterior"}</div><div style={{fontSize:16,fontWeight:700,color:TEXT2}}>{fmt(prevVal,currency)}</div></div>
            <div><div style={{fontSize:10,color:TEXT2}}>{lang==="en"?"Current count":"Conteo actual"}</div><div style={{fontSize:16,fontWeight:700,color:ACCENT}}>{fmt(totalVal,currency)}</div></div>
          </div>
          <div style={{textAlign:"right"}}>
            <div style={{fontSize:10,color:TEXT2}}>{lang==="en"?"Change":"Variación"}</div>
            <div style={{fontSize:20,fontWeight:700,color:valDiff>=0?ACCENT:"#C42B1C",display:"flex",alignItems:"center",gap:4,justifyContent:"flex-end"}}>
              <i className={`ti ${valDiff>=0?"ti-trending-up":"ti-trending-down"}`}/>
              {valDiff>=0?"+":""}{valDiff.toFixed(2)} ({valDiffPct>=0?"+":""}{valDiffPct.toFixed(1)}%)
            </div>
          </div>
        </div>
      )}
      {mode==="saved"&&prevVal===null&&history.length===1&&(
        <div style={{background:SURF2,border:`1px solid ${BDR}`,borderRadius:10,padding:"10px 16px",fontSize:11,color:TEXT2}}>
          <i className="ti ti-info-circle" style={{marginRight:6}}/>{lang==="en"?"This is your first count — comparison will appear starting with the next one.":"Este es tu primer conteo — la comparación aparecerá a partir del próximo."}
        </div>
      )}
      {(mode==="counting"||mode==="saved")&&<>
        <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:10}}>
          {[
            {label:t("totalValue",lang),value:fmt(totalVal,currency),color:TEXT},
            {label:t("counted",lang),value:`${Object.values(counts).filter(c=>c.sealed!==""||c.loose!=="").length}/${ingredients.length}`,color:TEXT},
            {label:t("outOfStock",lang),value:ingredients.filter(i=>{const c=dc?.[i.id];return c&&tot(i,c)===0}).length,color:"#C42B1C"},
          ].map((s,i)=>(
            <div key={i} style={{background:SURF,border:`1px solid ${BDR}`,borderRadius:12,padding:"14px 16px"}}>
              <div style={{fontSize:13,color:TEXT2,marginBottom:4}}>{s.label}</div>
              <div style={{fontSize:20,fontWeight:700,color:s.color}}>{s.value}</div>
            </div>
          ))}
        </div>
        <select style={g.sel} value={fCat} onChange={e=>setFC(e.target.value)}>
          <option value="all">{t("all",lang)}</option>
          {CAT_ING.map(c=><option key={c.id} value={c.id}>{lang==="en"?c.label_en:c.label}</option>)}
        </select>
        {grouped.map(cat=>(
          <div key={cat.id} style={g.card}>
            <div style={g.catH(cat.color)}><span aria-hidden="true" style={{width:10,height:10,borderRadius:"50%",background:cat.color,flexShrink:0}}/>{lang==="en"?cat.label_en:cat.label}<span style={{marginLeft:"auto",fontSize:13,fontWeight:400,color:TEXT2}}>Est. {fmt(cat.items.reduce((s,ing)=>{const c=dc?.[ing.id];return s+(c?val(ing,c):0);},0),currency)}</span></div>
            {isMobile ? (
              <div>
                {cat.items.map((ing, idx)=>{
                  const c=dc?.[ing.id]||{sealed:"",loose:""};
                  const t2=tot(ing,c);const v=val(ing,c);
                  const numInp={...g.inp,width:"100%",textAlign:"center",fontSize:16,padding:"8px 6px"};
                  return (
                    <div key={ing.id} style={{position:"relative",padding:"12px 16px",display:"flex",flexDirection:"column",gap:8}}>
                      {idx>0&&<span aria-hidden="true" style={{position:"absolute",left:16,right:0,top:0,height:1,background:BDR}}/>}
                      <div style={{display:"flex",alignItems:"baseline",gap:8}}>
                        <div style={{flex:1,minWidth:0}}>
                          <div style={{fontSize:15,color:TEXT}}>{ing.name}</div>
                          <div style={{fontSize:12,color:TEXT2}}>{currency}{getCostPerBaseUnit(ing).toFixed(3)}/{ing.unit_use}{ing.pack_size?` · 1 ${ing.unit_purchase} = ${ing.pack_size} ${ing.unit_use}`:""}</div>
                        </div>
                        <div style={{textAlign:"right",flexShrink:0}}>
                          <div style={{fontSize:15,fontWeight:600,color:t2>0?TEXT:TEXT2}}>{t2>0?`${+t2.toFixed(2)} ${ing.unit_use}`:"—"}</div>
                          {v>0&&<div style={{fontSize:12,color:TEXT2}}>{fmt(v,currency)}</div>}
                        </div>
                      </div>
                      <div style={{display:"grid",gridTemplateColumns:ing.pack_size?"1fr 1fr":"1fr",gap:8}}>
                        {ing.pack_size&&<label style={{display:"flex",flexDirection:"column",gap:3}}>
                          <span style={{fontSize:12,color:TEXT2}}>{lang==="en"?"Sealed":"Cerrados"} ({ing.unit_purchase})</span>
                          <input style={numInp} type="text" inputMode="decimal" placeholder="0" value={c.sealed} disabled={mode==="saved"} onChange={e=>upd(ing.id,"sealed",e.target.value)}/>
                        </label>}
                        <label style={{display:"flex",flexDirection:"column",gap:3}}>
                          <span style={{fontSize:12,color:TEXT2}}>{lang==="en"?"Loose":"Sueltas"} ({ing.unit_use})</span>
                          <input style={numInp} type="text" inputMode="decimal" placeholder="0" value={c.loose} disabled={mode==="saved"} onChange={e=>upd(ing.id,"loose",e.target.value)}/>
                        </label>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
            <div style={{overflowX:"auto"}}>
              <table style={{width:"100%",borderCollapse:"collapse",fontSize:12}}>
                <thead><tr><th style={g.th}>{t("ingredient",lang)}</th><th style={g.th}>{currency}/{lang==="en"?"unit":"unidad"}</th><th style={g.th}>{t("sealedPacks",lang)}</th><th style={g.th}>{t("loosePacks",lang)}</th><th style={g.th}>{t("total",lang)}</th><th style={g.th}>{t("valueCol",lang)} {currency}</th></tr></thead>
                <tbody>
                  {cat.items.map(ing=>{
                    const c=dc?.[ing.id]||{sealed:"",loose:""};
                    const t2=tot(ing,c);const v=val(ing,c);
                    const pu=getCostPerBaseUnit(ing);
                    return (
                      <tr key={ing.id} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                        <td style={{...g.td,fontWeight:500}}>{ing.name}{ing.pack_size&&<div style={{fontSize:11,color:TEXT2}}>1 {ing.unit_purchase} = {ing.pack_size} {ing.unit_use}</div>}</td>
                        <td style={{...g.td,color:TEXT2}}>{currency}{pu.toFixed(3)}/{ing.unit_use}</td>
                        <td style={g.td}>{ing.pack_size
                          ? <div>
                              <div style={{fontSize:11,color:TEXT2,marginBottom:2}}>{lang==="en"?"packs":"empaques"} ({ing.unit_purchase})</div>
                              <input style={{...g.inp,width:70,textAlign:"center"}} type="text" inputMode="decimal" placeholder="0" value={c.sealed} disabled={mode==="saved"} onChange={e=>upd(ing.id,"sealed",e.target.value)}/>
                              {parseFloat(c.sealed)>0&&<div style={{fontSize:11,color:TEXT2,textAlign:"center"}}>={parseFloat(c.sealed)*ing.pack_size} {ing.unit_use}</div>}
                            </div>
                          : <span style={{fontSize:11,color:TEXT2}}>N/A</span>}
                        </td>
                        <td style={g.td}>
                          <div style={{fontSize:11,color:TEXT2,marginBottom:2}}>{ing.unit_use}</div>
                          <input style={{...g.inp,width:70,textAlign:"center"}} type="text" inputMode="decimal" placeholder="0" value={c.loose} disabled={mode==="saved"} onChange={e=>upd(ing.id,"loose",e.target.value)}/>
                        </td>
                        <td style={{...g.td,fontWeight:600,color:t2>0?TEXT:TEXT2}}>{t2>0?`${t2.toFixed(2)} ${ing.unit_use}`:"—"}</td>
                        <td style={{...g.td,fontWeight:600,color:v>0?TEXT:TEXT2}}>{v>0?fmt(v,currency):"—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </div>
        ))}
      </>}
      {mode==="view"&&!saved&&<div style={{...g.card,padding:40,textAlign:"center"}}>
        <i className="ti ti-clipboard-list" style={{fontSize:44,color:TEXT2,display:"block",marginBottom:12}}/>
        <div style={{fontSize:14,fontWeight:600,marginBottom:8}}>{t("noInventoryYet",lang)}</div>
        {!viewOnly&&<button style={g.btnP} onClick={start}><i className="ti ti-clipboard-list"/>{t("startFirstCount",lang)}</button>}
      </div>}
    </div>
  );
}

// ─── SHOPPING ────────────────────────────────────────────────────────────────
function Shopping() {
  const { ingredients, lang, currency, unitSystem, mainSupplier } = useApp();
  const _shopDu = defaultUnits(unitSystem);
  const [items,setItems]=useState([]);
  const [showAdd,setShowAdd]=useState(false);
  const [ni,setNI]=useState({name:"",category:"carnes",unit:_shopDu.unit_purchase,qty:"",price:"",note:"",group:"storerun"});
  const [fCat,setFC]=useState("all");
  const [fGroup,setFGroup]=useState("all");
  const toggle=(id)=>setItems(p=>p.map(i=>i.id===id?{...i,checked:!i.checked}:i));
  const updQ=(id,v)=>setItems(p=>p.map(i=>i.id===id?{...i,qty:v}:i));
  const updN=(id,v)=>setItems(p=>p.map(i=>i.id===id?{...i,note:v}:i));
  const rem=(id)=>setItems(p=>p.filter(i=>i.id!==id));
  function add(){if(!ni.name.trim())return;setItems(p=>[...p,{id:Date.now(),name:ni.name,category:ni.category,unit:ni.unit,price:parseFloat(ni.price)||0,qty:parseFloat(ni.qty)||1,auto:false,checked:false,note:ni.note,supplier:"",group:ni.group}]);setNI({name:"",category:"carnes",unit:_shopDu.unit_purchase,qty:"",price:"",note:"",group:"storerun"});setShowAdd(false);}
  const groupFiltered=fGroup==="all"?items:items.filter(i=>i.group===fGroup);
  const filtered=fCat==="all"?groupFiltered:groupFiltered.filter(i=>i.category===fCat);
  const grouped=CAT_ING.map(c=>({...c,items:filtered.filter(i=>i.category===c.id)})).filter(c=>c.items.length>0);
  const totalEst=items.reduce((s,i)=>s+(parseFloat(i.qty)||0)*i.price,0);
  const totalChk=items.filter(i=>i.checked).reduce((s,i)=>s+(parseFloat(i.qty)||0)*i.price,0);
  const providerItems=items.filter(i=>i.group==="provider");
  const storeRunItems=items.filter(i=>i.group==="storerun");


  return (
    <div style={{padding:20,display:"flex",flexDirection:"column",gap:16}}>
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:10}}>
        {[{label:t("totalItems",lang),value:items.length,color:TEXT},{label:t("pending",lang),value:items.filter(i=>!i.checked).length,color:"#9D5D00"},{label:t("alreadyBought",lang),value:fmt(totalChk,currency),color:ACCENT},{label:t("totalEst",lang),value:fmt(totalEst,currency),color:"#0062CC"}].map((s,i)=>(
          <div key={i} style={{background:SURF,border:`1px solid ${BDR}`,borderRadius:12,padding:"14px 16px"}}>
            <div style={{fontSize:13,color:TEXT2,marginBottom:4}}>{s.label}</div>
            <div style={{fontSize:18,fontWeight:700,color:s.color}}>{s.value}</div>
          </div>
        ))}
      </div>
      <div style={{display:"flex",gap:4,background:SURF2,borderRadius:10,padding:4,width:"fit-content"}}>
        {[["all",lang==="en"?"All":"Todo"],["provider",`📦 ${mainSupplier}`],["storerun",lang==="en"?"🛒 Store Run":"🛒 Store Run"]].map(([id,label])=>(
          <button key={id} style={{background:fGroup===id?SURF:"transparent",color:fGroup===id?TEXT:TEXT2,border:"none",borderRadius:8,padding:"7px 14px",fontSize:11,fontWeight:fGroup===id?600:400,cursor:"pointer"}} onClick={()=>setFGroup(id)}>
            {label}{id==="provider"&&providerItems.length>0&&<span style={{marginLeft:5,fontSize:9,background:"rgba(200,49,43,0.15)",color:ACCENT,padding:"1px 5px",borderRadius:99}}>{providerItems.length}</span>}
            {id==="storerun"&&storeRunItems.length>0&&<span style={{marginLeft:5,fontSize:9,background:"rgba(0,98,204,0.2)",color:"#0062CC",padding:"1px 5px",borderRadius:99}}>{storeRunItems.length}</span>}
          </button>
        ))}
      </div>
      <div style={{display:"flex",gap:10,flexWrap:"wrap"}}>
        <select style={g.sel} value={fCat} onChange={e=>setFC(e.target.value)}><option value="all">{t("all",lang)}</option>{CAT_ING.map(c=><option key={c.id} value={c.id}>{lang==="en"?c.label_en:c.label}</option>)}</select>
        <button style={g.btnP} onClick={()=>setShowAdd(v=>!v)}><i className={`ti ${showAdd?"ti-x":"ti-plus"}`}/>{showAdd?t("cancel",lang):t("addItem",lang)}</button>
        {items.some(i=>i.checked)&&<button style={g.btnD} onClick={()=>setItems(p=>p.filter(i=>!i.checked))}><i className="ti ti-trash"/>{t("clearBought",lang)}</button>}
      </div>
      {showAdd&&<div style={{...g.card,padding:14}}>
        <div style={{display:"flex",gap:10,flexWrap:"wrap",marginBottom:10}}>
          <div style={{flex:2,minWidth:130,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("name",lang)}</label><input style={g.inp} value={ni.name} onChange={e=>setNI(n=>({...n,name:e.target.value}))}/></div>
          <div style={{flex:1,minWidth:110,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("category",lang)}</label><select style={{...g.inp,padding:"6px 8px"}} value={ni.category} onChange={e=>setNI(n=>({...n,category:e.target.value}))}>{CAT_ING.map(c=><option key={c.id} value={c.id}>{lang==="en"?c.label_en:c.label}</option>)}</select></div>
          <div style={{width:75,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("qty",lang)}</label><input style={g.inp} type="text" inputMode="decimal" value={ni.qty} onChange={e=>setNI(n=>({...n,qty:e.target.value}))}/></div>
          <div style={{width:100,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("unit",lang)}</label><select style={{...g.inp,padding:"6px 8px"}} value={ni.unit} onChange={e=>setNI(n=>({...n,unit:e.target.value}))}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select></div>
          <div style={{width:90,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("price",lang)}/u</label><input style={g.inp} type="text" inputMode="decimal" value={ni.price} onChange={e=>setNI(n=>({...n,price:e.target.value}))}/></div>
          <div style={{width:130,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{lang==="en"?"Where":"Dónde"}</label><select style={{...g.inp,padding:"6px 8px"}} value={ni.group} onChange={e=>setNI(n=>({...n,group:e.target.value}))}><option value="provider">📦 {mainSupplier}</option><option value="storerun">🛒 Store Run</option></select></div>
          <div style={{flex:2,minWidth:130,display:"flex",flexDirection:"column",gap:4}}><label style={g.lbl}>{t("note",lang)}</label><input style={g.inp} placeholder={t("optionalNote",lang)} value={ni.note} onChange={e=>setNI(n=>({...n,note:e.target.value}))}/></div>
        </div>
        <button style={g.btnP} onClick={add}><i className="ti ti-check"/>{t("addToList",lang)}</button>
      </div>}
      {grouped.map(cat=>(
        <div key={cat.id} style={g.card}>
          <div style={{...g.catH(cat.color),justifyContent:"space-between"}}>
            <div style={{display:"flex",alignItems:"center",gap:8}}><i className="ti ti-tag" style={{fontSize:13}}/>{lang==="en"?cat.label_en:cat.label}<span style={{fontSize:10,fontWeight:400,opacity:0.7}}>({cat.items.length})</span></div>
            <span style={{fontSize:11,fontWeight:600}}>Est. {fmt(cat.items.reduce((s,i)=>s+(parseFloat(i.qty)||0)*i.price,0),currency)}</span>
          </div>
          {cat.items.map(item=>(
            <div key={item.id} style={{display:"flex",alignItems:"center",gap:10,padding:"10px 14px",borderBottom:`1px solid ${BDR}`,opacity:item.checked?0.5:1}}>
              <div style={{width:20,height:20,borderRadius:5,border:`2px solid ${item.checked?ACCENT:BDR}`,background:item.checked?"rgba(200,49,43,0.10)":"transparent",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",flexShrink:0}} onClick={()=>toggle(item.id)}>
                {item.checked&&<i className="ti ti-check" style={{fontSize:11,color:ACCENT}}/>}
              </div>
              <div style={{flex:1,cursor:"pointer"}} onClick={()=>toggle(item.id)}>
                <div style={{fontSize:13,fontWeight:500,textDecoration:item.checked?"line-through":"none"}}>{item.name}</div>
                <div style={{display:"flex",gap:6,marginTop:2}}>
                  {item.group==="provider"&&<span style={{fontSize:9,background:"rgba(200,49,43,0.10)",color:ACCENT,padding:"1px 6px",borderRadius:99,fontWeight:600}}>📦 {mainSupplier}</span>}
                  {item.group==="storerun"&&<span style={{fontSize:9,background:"rgba(0,98,204,0.15)",color:"#0062CC",padding:"1px 6px",borderRadius:99,fontWeight:600}}>🛒 Store Run</span>}
                  {item.note&&<span style={{fontSize:10,color:TEXT2,fontStyle:"italic"}}>"{item.note}"</span>}
                </div>
              </div>
              <input style={{...g.inp,width:60,textAlign:"center"}} type="text" inputMode="decimal" value={item.qty} onChange={e=>updQ(item.id,e.target.value)} onClick={e=>e.stopPropagation()}/>
              <span style={{fontSize:11,color:TEXT2}}>{item.unit}</span>
              <span style={{fontWeight:700,color:"#9D5D00",fontSize:12,minWidth:60,textAlign:"right"}}>{fmt((parseFloat(item.qty)||0)*item.price,currency)}</span>
              <input style={{...g.inp,width:130,fontSize:11}} placeholder={lang==="en"?"Note...":"Nota..."} value={item.note} onChange={e=>updN(item.id,e.target.value)} onClick={e=>e.stopPropagation()}/>
              <button style={{...g.btnD,padding:"5px 9px"}} onClick={()=>rem(item.id)}><i className="ti ti-trash"/></button>
            </div>
          ))}
          <div style={{padding:"8px 14px",background:SURF2,display:"flex",justifyContent:"space-between",fontSize:11}}>
            <span style={{color:TEXT2}}>{cat.items.filter(i=>i.checked).length}/{cat.items.length} {t("bought",lang)}</span>
            <span style={{fontWeight:700,color:"#9D5D00"}}>{t("subtotal",lang)}: {fmt(cat.items.reduce((s,i)=>s+(parseFloat(i.qty)||0)*i.price,0),currency)}</span>
          </div>
        </div>
      ))}
      {items.length>0&&<div style={{background:SURF,border:`1px solid ${BDR}`,borderRadius:12,padding:"14px 20px",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
        <div style={{display:"flex",gap:24}}>
          <div><div style={{fontSize:10,color:TEXT2}}>{t("alreadyBought",lang)}</div><div style={{fontSize:18,fontWeight:700,color:ACCENT}}>{fmt(totalChk,currency)}</div></div>
          <div><div style={{fontSize:10,color:TEXT2}}>{t("pending",lang)}</div><div style={{fontSize:18,fontWeight:700,color:"#9D5D00"}}>{fmt(totalEst-totalChk,currency)}</div></div>
        </div>
        <div style={{textAlign:"right"}}><div style={{fontSize:10,color:TEXT2}}>{t("estTotal",lang)}</div><div style={{fontSize:22,fontWeight:700}}>{fmt(totalEst,currency)}</div></div>
      </div>}
    </div>
  );
}

// ─── SETTINGS ────────────────────────────────────────────────────────────────
const WASTE_REASONS_ES = ["Vencimiento","Error de cocina","Sobras del día","Daño / Derrame","Otro"];
const WASTE_REASONS_EN = ["Expired","Cooking error","End of day leftovers","Damage / Spill","Other"];
function translateReason(reason, toLang) {
  if (toLang==="en") {
    const i = WASTE_REASONS_ES.indexOf(reason);
    return i>=0 ? WASTE_REASONS_EN[i] : reason;
  } else {
    const i = WASTE_REASONS_EN.indexOf(reason);
    return i>=0 ? WASTE_REASONS_ES[i] : reason;
  }
}

function WasteLog() {
  const { ingredients, recipes, lang, currency, currentUser, viewOnly } = useApp();
  const isMobile = useIsMobile();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [filter, setFilter] = useState("all"); // all, ingredient, recipe
  const [confirmDelete, setConfirmDelete] = useState(null); // id to confirm delete
  const [form, setForm] = useState({ type:"ingredient", item_id:"", item_name:"", quantity:"", unit:"", reason:"", notes:"" });
  const sf = (k,v) => setForm(x=>({...x,[k]:v}));
  const reasons = WASTE_REASONS_ES; // Always store in Spanish internally

  useEffect(() => {
    async function load() {
      const rid = currentUser?.restaurant_id;
      const { data, error } = await supabase.from("waste_log").select("*").eq("restaurant_id", rid).order("logged_at", { ascending: false });
      if (!error && data) setLogs(data);
      setLoading(false);
    }
    load();
  }, []);

  // Calculate cost based on type — respects the unit the user entered
  function calcCost(type, itemId, qty, unit) {
    const q = parseFloat(qty) || 0;
    if (q <= 0) return 0;
    if (type === "ingredient") {
      const ing = ingredients.find(i => i.id === parseInt(itemId));
      if (!ing) return 0;
      // Convert qty from the logged unit → ing.unit_use, then apply cost per unit_use
      const loggedUnit = unit || ing.unit_use;
      return qtyInIngUse(q, loggedUnit, ing).qty * getCostPerBaseUnit(ing);
    } else {
      const rec = recipes.find(r => r.id === parseInt(itemId));
      if (!rec) return 0;
      const c = calcRecipe(rec, ingredients, recipes);
      return q * c.cpp;
    }
  }

  async function save() {
    if (!form.item_id || !form.quantity || !form.reason) return;
    const cost = calcCost(form.type, form.item_id, form.quantity, form.unit);
    const entry = {
      type: form.type,
      item_id: parseInt(form.item_id),
      item_name: form.item_name,
      quantity: parseFloat(form.quantity),
      unit: form.unit,
      reason: form.reason,
      cost,
      notes: form.notes,
      restaurant_id: currentUser?.restaurant_id,
    };
    const { data, error } = await supabase.from("waste_log").insert(entry).select().single();
    if (error) { alert("Error guardando: " + error.message); return; }

    setLogs(p => [data, ...p]);
    setForm({ type:"ingredient", item_id:"", item_name:"", quantity:"", unit:"", reason:"", notes:"" });
    setShowForm(false);
  }

  // #1 — delete with confirmation
  async function remove(id) {
    if (confirmDelete !== id) { setConfirmDelete(id); return; }
    const { error } = await supabase.from("waste_log").delete().eq("id", id);
    if (error) { alert("Error eliminando: " + error.message); return; }
    setLogs(p => p.filter(l => l.id !== id));
    setConfirmDelete(null);
  }

  // #2 — CSV export
  function exportCSV() {
    const rows = [
      [lang==="en"?"Date":"Fecha", lang==="en"?"Type":"Tipo", lang==="en"?"Item":"Ítem", lang==="en"?"Quantity":"Cantidad", lang==="en"?"Unit":"Unidad", lang==="en"?"Reason":"Razón", lang==="en"?"Cost lost":"Costo perdido", lang==="en"?"Notes":"Notas"],
      ...filtered.map(l => [
        new Date(l.logged_at).toLocaleDateString(),
        l.type==="ingredient"?(lang==="en"?"Ingredient":"Ingrediente"):(lang==="en"?"Dish":"Plato"),
        l.item_name,
        l.quantity,
        l.unit,
        translateReason(l.reason, lang),
        parseFloat(l.cost||0).toFixed(2),
        l.notes||""
      ])
    ];
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(",")).join("\n");
    const blob = new Blob(["﻿"+csv], { type:"text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `waste_log_${new Date().toISOString().slice(0,10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  const filtered = filter === "all" ? logs : logs.filter(l => l.type === filter);
  // #5 — footer total uses filtered, KPIs always use all logs
  const filteredCost = filtered.reduce((s, l) => s + (parseFloat(l.cost) || 0), 0);
  const totalCost = logs.reduce((s, l) => s + (parseFloat(l.cost) || 0), 0);
  const todayCost = logs.filter(l => new Date(l.logged_at).toDateString() === new Date().toDateString()).reduce((s, l) => s + (parseFloat(l.cost) || 0), 0);
  const weekCost = logs.filter(l => (new Date() - new Date(l.logged_at)) < 7 * 24 * 60 * 60 * 1000).reduce((s, l) => s + (parseFloat(l.cost) || 0), 0);

  // Group reasons for summary
  const byReason = {};
  logs.forEach(l => { byReason[l.reason] = (byReason[l.reason] || 0) + (parseFloat(l.cost) || 0); });
  // #4 — topReason with % of total
  const topReason = Object.entries(byReason).sort((a,b) => b[1]-a[1])[0];
  const topReasonPct = topReason && totalCost > 0 ? Math.round((topReason[1]/totalCost)*100) : 0;

  // #3 — mini chart: last 7 days daily cost
  const wasteChart = (()=>{
    const days = Array.from({length:7}, (_,i)=>{
      const d = new Date(); d.setDate(d.getDate()-6+i);
      return { label: d.toLocaleDateString(lang==="en"?"en-US":"es", {weekday:"short"}), date: d.toDateString(), cost:0 };
    });
    logs.forEach(l => {
      const ds = new Date(l.logged_at).toDateString();
      const day = days.find(d => d.date === ds);
      if (day) day.cost += parseFloat(l.cost) || 0;
    });
    return days;
  })();
  const maxDayCost = Math.max(...wasteChart.map(d=>d.cost), 0.01);

  return (
    <div style={{padding:20, display:"flex", flexDirection:"column", gap:16}}>
      {/* Summary cards */}
      <div style={{display:"grid", gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))", gap:10}}>
        {[
          {label:lang==="en"?"Lost today":"Pérdida hoy",       value:fmt(todayCost,currency),  color:"#C42B1C"},
          {label:lang==="en"?"Lost this week":"Esta semana",    value:fmt(weekCost,currency),   color:"#9D5D00"},
          {label:lang==="en"?"Total logged":"Total registrado", value:fmt(totalCost,currency),  color:TEXT},
          // #4 — top reason + % del total
          {label:lang==="en"?"Top reason":"Mayor causa", value:topReason?translateReason(topReason[0],lang):"—", sub:topReason&&totalCost>0?`${topReasonPct}% ${lang==="en"?"of total":"del total"}`:null, color:TEXT, small:true},
        ].map((s,i) => (
          <div key={i} style={{background:SURF, border:`1px solid ${BDR}`, borderRadius:12, padding:"14px 16px"}}>
            <div style={{fontSize:13, color:TEXT2, marginBottom:4}}>{s.label}</div>
            <div style={{fontSize:s.small?15:20, fontWeight:700, color:s.color, lineHeight:1.3}}>{s.value}</div>
            {s.sub && <div style={{fontSize:12, color:TEXT2, marginTop:2}}>{s.sub}</div>}
          </div>
        ))}
      </div>

      {/* #3 — Mini 7-day chart */}
      {logs.length > 0 && (
        <div style={{...g.card, padding:"14px 16px"}}>
          <div style={{fontSize:11, fontWeight:600, color:TEXT2, marginBottom:10}}>{lang==="en"?"Waste — last 7 days":"Desperdicio — últimos 7 días"}</div>
          <div style={{display:"flex", gap:4, alignItems:"flex-end", height:52}}>
            {wasteChart.map((d,i) => {
              const pct = d.cost / maxDayCost;
              const barH = Math.max(pct * 44, d.cost > 0 ? 4 : 2);
              const isToday = i === 6;
              return (
                <div key={i} style={{flex:1, display:"flex", flexDirection:"column", alignItems:"center", gap:3}}>
                  <div style={{fontSize:9, color:TEXT2, fontWeight:isToday?700:400}}>{d.cost>0?fmt(d.cost,currency):""}</div>
                  <div style={{width:"100%", height:barH, background:isToday?ACCENT:d.cost>0?"rgba(200,49,43,0.35)":BDR, borderRadius:"3px 3px 0 0", transition:"height 0.3s"}}/>
                  <div style={{fontSize:9, color:isToday?ACCENT:TEXT2, fontWeight:isToday?700:400}}>{d.label}</div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Controls */}
      <div style={{display:"flex", gap:10, flexWrap:"wrap", alignItems:"center"}}>
        <div style={{display:"flex", gap:4, background:SURF2, borderRadius:10, padding:4}}>
          {[["all", lang==="en"?"All":"Todo"], ["ingredient", lang==="en"?"Ingredients":"Ingredientes"], ["recipe", lang==="en"?"Dishes":"Platos"]].map(([id, label]) => (
            <button key={id} style={{background:filter===id?SURF:"transparent", color:filter===id?TEXT:TEXT2, border:"none", borderRadius:8, padding:"7px 14px", fontSize:11, fontWeight:filter===id?600:400, cursor:"pointer"}} onClick={()=>setFilter(id)}>{label}</button>
          ))}
        </div>
        <div style={{marginLeft:"auto", display:"flex", gap:8}}>
          {/* #2 — CSV export button */}
          {filtered.length > 0 && (
            <button style={g.btnS} onClick={exportCSV}>
              <i className="ti ti-download" style={{fontSize:13}}/>{lang==="en"?"Export CSV":"Exportar CSV"}
            </button>
          )}
          {!viewOnly&&<button style={g.btnP} onClick={()=>setShowForm(v=>!v)}>
            <i className={`ti ${showForm?"ti-x":"ti-plus"}`}/>{showForm?(lang==="en"?"Cancel":"Cancelar"):(lang==="en"?"Log waste":"Registrar desperdicio")}
          </button>}
        </div>
      </div>

      {/* Form */}
      {showForm && <div style={{...g.card, padding:16, display:"flex", flexDirection:"column", gap:12}}>
        <div style={{fontSize:17, fontWeight:600}}>{lang==="en"?"New waste entry":"Nuevo registro de desperdicio"}</div>

        {/* Type selector */}
        <div role="radiogroup" style={{display:"flex", gap:2, background:"rgba(120,120,128,0.12)", borderRadius:9, padding:2, maxWidth:360}}>
          {[["ingredient", lang==="en"?"Ingredient":"Ingrediente"], ["recipe", lang==="en"?"Dish":"Plato"]].map(([id, label]) => (
            <button key={id} type="button" role="radio" aria-checked={form.type===id} style={{flex:1, padding:"7px 14px", borderRadius:7, border:"none", background:form.type===id?SURF:"transparent", boxShadow:form.type===id?"0 1px 3px rgba(0,0,0,0.12)":"none", color:TEXT, cursor:"pointer", fontSize:13, fontWeight:form.type===id?600:400}} onClick={()=>setForm(x=>({...x, type:id, item_id:"", item_name:"", unit:""}))}>
              {label}
            </button>
          ))}
        </div>

        <div style={{display:"flex", gap:10, flexWrap:"wrap"}}>
          {/* Item selector */}
          <div style={{flex:2, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{form.type==="ingredient"?(lang==="en"?"Ingredient":"Ingrediente"):(lang==="en"?"Dish":"Plato")}</label>
            <select style={{...g.sel, width:"100%"}} value={form.item_id} onChange={e=>{
              const id = e.target.value;
              const item = form.type==="ingredient" ? ingredients.find(i=>i.id===parseInt(id)) : recipes.find(r=>r.id===parseInt(id));
              sf("item_id", id);
              sf("item_name", item?.name || "");
              sf("unit", form.type==="ingredient" ? (item?.unit_use || "") : (lang==="en"?"portion":"porción"));
            }}>
              <option value="">{lang==="en"?"— Select —":"— Seleccionar —"}</option>
              {form.type==="ingredient"
                ? ingredients.map(i => <option key={i.id} value={i.id}>{i.name}</option>)
                : recipes.map(r => <option key={r.id} value={r.id}>{lang==="en"&&r.name_en?r.name_en:r.name}</option>)
              }
            </select>
          </div>

          {/* Quantity */}
          <div style={{width:90, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Quantity":"Cantidad"}</label>
            <input style={g.inp} type="text" inputMode="decimal" value={form.quantity} onChange={e=>sf("quantity", e.target.value)}/>
          </div>

          {/* Unit */}
          <div style={{width:90, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Unit":"Unidad"}</label>
            {form.type==="ingredient"
              ? <select style={{...g.sel, width:"100%"}} value={form.unit} onChange={e=>sf("unit", e.target.value)}>{getUnits(lang).map(u=><option key={u}>{u}</option>)}</select>
              : <input style={g.inp} value={form.unit} readOnly/>
            }
          </div>

          {/* Reason */}
          <div style={{flex:2, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Reason":"Razón"}</label>
            <select style={{...g.sel, width:"100%"}} value={form.reason} onChange={e=>sf("reason", e.target.value)}>
              <option value="">{lang==="en"?"— Select reason —":"— Seleccionar razón —"}</option>
              {reasons.map((r,i) => <option key={r} value={r}>{lang==="en"?WASTE_REASONS_EN[i]:r}</option>)}
            </select>
          </div>
        </div>

        {/* Cost preview */}
        {form.item_id && form.quantity && <div style={{background:"rgba(196,43,28,0.06)", border:"1px solid rgba(196,43,28,0.2)", borderRadius:8, padding:"10px 14px", fontSize:12, color:"#C42B1C"}}>
          <i className="ti ti-currency-dollar" style={{marginRight:6}}/>
          {lang==="en"?"Estimated loss:":"Pérdida estimada:"} <strong>{fmt(calcCost(form.type, form.item_id, form.quantity, form.unit),currency)}</strong>
        </div>}

        {/* Notes */}
        <div style={{display:"flex", flexDirection:"column", gap:4}}>
          <label style={g.lbl}>{lang==="en"?"Notes (optional)":"Notas (opcional)"}</label>
          <input style={g.inp} placeholder={lang==="en"?"Add any details...":"Agrega detalles..."} value={form.notes} onChange={e=>sf("notes", e.target.value)}/>
        </div>

        <div style={{display:"flex", gap:10}}>
          <button style={{...g.btnP, flex:1, justifyContent:"center"}} onClick={save}><i className="ti ti-check"/>{lang==="en"?"Save entry":"Guardar registro"}</button>
          <button style={g.btnS} onClick={()=>setShowForm(false)}>{lang==="en"?"Cancel":"Cancelar"}</button>
        </div>
      </div>}

      {/* Log table */}
      {loading ? <div style={{textAlign:"center", padding:30, color:TEXT2}}><i className="ti ti-loader" style={{fontSize:24, display:"block", marginBottom:8}}/>{lang==="en"?"Loading...":"Cargando..."}</div>
      : filtered.length === 0 ? <div style={{...g.card, padding:40, textAlign:"center"}}>
          <i className="ti ti-trash-off" style={{fontSize:44, color:TEXT2, display:"block", marginBottom:12}}/>
          <div style={{fontSize:14, fontWeight:600, marginBottom:6}}>{lang==="en"?"No waste logged yet":"Sin registros de desperdicio todavía"}</div>
          <div style={{fontSize:11, color:TEXT2}}>{lang==="en"?"Use the button above to log your first entry":"Usa el botón de arriba para registrar el primero"}</div>
        </div>
      : <div style={g.card}>
          {isMobile ? (
            <div>
              {filtered.map((log, idx) => (
                <div key={log.id} style={{position:"relative",display:"flex",alignItems:"center",gap:10,padding:"10px 12px 10px 16px",minHeight:56}}>
                  {idx>0&&<span aria-hidden="true" style={{position:"absolute",left:16,right:0,top:0,height:1,background:BDR}}/>}
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{fontSize:15,color:TEXT,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{log.item_name}</div>
                    <div style={{fontSize:12,color:TEXT2}}>{new Date(log.logged_at).toLocaleDateString()} · {log.quantity} {log.unit} · {translateReason(log.reason, lang)}</div>
                    {log.notes && <div style={{fontSize:12,color:TEXT2,fontStyle:"italic"}}>{log.notes}</div>}
                  </div>
                  <div style={{fontSize:15,fontWeight:600,color:FC_ERR,flexShrink:0}}>{fmt(parseFloat(log.cost||0),currency)}</div>
                  {confirmDelete === log.id
                    ? <>
                        <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>remove(log.id)} title={lang==="en"?"Yes, delete":"Sí, eliminar"} aria-label={lang==="en"?"Yes, delete":"Sí, eliminar"}><i className="ti ti-check" style={{fontSize:17}}/></button>
                        <button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>setConfirmDelete(null)} title={lang==="en"?"Cancel":"Cancelar"} aria-label={lang==="en"?"Cancel":"Cancelar"}><i className="ti ti-x" style={{fontSize:17}}/></button>
                      </>
                    : viewOnly ? null : <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>remove(log.id)} title={lang==="en"?"Delete":"Eliminar"} aria-label={`${lang==="en"?"Delete":"Eliminar"}: ${log.item_name||""}`}><i className="ti ti-trash" style={{fontSize:17}}/></button>}
                </div>
              ))}
            </div>
          ) : (
          <div style={{overflowX:"auto"}}>
            <table style={{width:"100%", borderCollapse:"collapse", fontSize:12}}>
              <thead><tr>
                <th style={g.th}>{lang==="en"?"Date":"Fecha"}</th>
                <th style={g.th}>{lang==="en"?"Type":"Tipo"}</th>
                <th style={g.th}>{lang==="en"?"Item":"Ítem"}</th>
                <th style={g.th}>{lang==="en"?"Quantity":"Cantidad"}</th>
                <th style={g.th}>{lang==="en"?"Reason":"Razón"}</th>
                <th style={g.th}>{lang==="en"?"Cost lost":"Costo perdido"}</th>
                <th style={g.th}>{lang==="en"?"Notes":"Notas"}</th>
                <th style={g.th}>{lang==="en"?"Actions":"Acciones"}</th>
              </tr></thead>
              <tbody>
                {filtered.map(log => (
                  <tr key={log.id} onMouseEnter={e=>e.currentTarget.style.background=SURF2} onMouseLeave={e=>e.currentTarget.style.background="transparent"}>
                    <td style={g.td}>{new Date(log.logged_at).toLocaleDateString()}</td>
                    <td style={g.td}>
                      <span style={g.badge(log.type==="ingredient"?"gray":"info")}>
                        {log.type==="ingredient"?(lang==="en"?"Ingredient":"Ingrediente"):(lang==="en"?"Dish":"Plato")}
                      </span>
                    </td>
                    <td style={{...g.td, fontWeight:600}}>{log.item_name}</td>
                    <td style={g.td}>{log.quantity} {log.unit}</td>
                    <td style={g.td}><span style={g.badge("warn")}>{translateReason(log.reason, lang)}</span></td>
                    <td style={{...g.td, fontWeight:700, color:"#C42B1C"}}>{fmt(parseFloat(log.cost||0),currency)}</td>
                    <td style={{...g.td, color:TEXT2, fontStyle:"italic"}}>{log.notes||"—"}</td>
                    {/* #1 — delete with confirmation */}
                    <td style={g.td}>
                      {confirmDelete === log.id
                        ? <div style={{display:"flex", gap:4, alignItems:"center"}}>
                            <span style={{fontSize:12, color:FC_ERR, fontWeight:600}}>{lang==="en"?"Sure?":"¿Seguro?"}</span>
                            <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>remove(log.id)} title={lang==="en"?"Yes, delete":"Sí, eliminar"} aria-label={lang==="en"?"Yes, delete":"Sí, eliminar"}><i className="ti ti-check" style={{fontSize:17}}/></button>
                            <button style={{...g.btnI,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>setConfirmDelete(null)} title={lang==="en"?"Cancel":"Cancelar"} aria-label={lang==="en"?"Cancel":"Cancelar"}><i className="ti ti-x" style={{fontSize:17}}/></button>
                          </div>
                        : viewOnly ? null : <button style={{...g.btnD,width:36,height:36,padding:0,justifyContent:"center"}} onClick={()=>remove(log.id)} title={lang==="en"?"Delete":"Eliminar"} aria-label={`${lang==="en"?"Delete":"Eliminar"}: ${log.item_name||""}`}><i className="ti ti-trash" style={{fontSize:17}}/></button>
                      }
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
          {/* #5 — footer total uses filtered */}
          <div style={{padding:"10px 16px", borderTop:`1px solid ${BDR}`, display:"flex", justifyContent:"flex-end", gap:20, fontSize:12}}>
            <span style={{color:TEXT2}}>{filtered.length} {lang==="en"?"entries":"registros"}{filter!=="all"?` (${lang==="en"?"filtered":"filtrado"})`:""}</span>
            <span style={{fontWeight:700, color:"#C42B1C"}}>{lang==="en"?"Total lost:":"Total perdido:"} {fmt(filteredCost,currency)}</span>
          </div>
        </div>
      }
    </div>
  );
}

function ShoppingList() {
  const { ingredients, lang, currency, unitSystem, currentUser } = useApp();
  const showToast = useToast();
  const rid = currentUser?.restaurant_id;

  // Par levels persisted in localStorage keyed by restaurant
  const PAR_KEY = `chefcost_par_${rid}`;
  const loadPar = () => { try { return JSON.parse(localStorage.getItem(PAR_KEY)||"{}"); } catch(e){return{};} };
  const savePar = (obj) => { try { localStorage.setItem(PAR_KEY, JSON.stringify(obj)); } catch(e){} };

  const [pars, setPars]       = useState(loadPar);   // { [ing.id]: number }
  const [onHand, setOnHand]   = useState({});         // { [ing.id]: number } — session only
  const [search, setSearch]   = useState("");
  const [fSup, setFSup]       = useState("all");
  const [showOrderOnly, setShowOrderOnly] = useState(false);

  const suppliers = ["all", ...[...new Set(ingredients.map(i=>i.supplier).filter(Boolean))].sort()];

  // Filtered ingredient list
  const filtered = ingredients.filter(i => {
    const matchSearch = !search || i.name.toLowerCase().includes(search.toLowerCase());
    const matchSup    = fSup==="all" || i.supplier===fSup;
    const matchOrder  = !showOrderOnly || needsOrder(i.id);
    return matchSearch && matchSup && matchOrder;
  });

  function needsOrder(id) {
    const par = parseFloat(pars[id])||0;
    const oh  = parseFloat(onHand[id])||0;
    return par > 0 && oh < par;
  }

  function setPar(id, val) {
    setPars(prev => {
      const next = {...prev, [id]: val};
      savePar(next);
      return next;
    });
  }

  function setOH(id, val) {
    setOnHand(prev => ({...prev, [id]: val}));
  }

  // Order list: ingredients where on_hand < par
  const orderList = ingredients.filter(i => needsOrder(i.id));
  const bySupplier = {};
  orderList.forEach(i => {
    const sup = i.supplier || (lang==="en"?"Other":"Otro");
    if (!bySupplier[sup]) bySupplier[sup] = [];
    bySupplier[sup].push(i);
  });

  function copyOrderList() {
    const date = new Date().toLocaleDateString(lang==="en"?"en-US":"es-US",{day:"numeric",month:"long",year:"numeric"});
    const header = lang==="en" ? `🛒 Order Guide — ${date}` : `🛒 Guía de pedidos — ${date}`;
    const lines = [header, ""];
    Object.entries(bySupplier).forEach(([sup, its]) => {
      lines.push(`📦 ${sup}`);
      its.forEach(i => {
        const par   = parseFloat(pars[i.id])||0;
        const oh    = parseFloat(onHand[i.id])||0;
        const need  = Math.max(0, par - oh);
        lines.push(`  • ${i.name} — ${need} ${i.unit_purchase} (par: ${par}, en mano: ${oh})`);
      });
      lines.push("");
    });
    navigator.clipboard.writeText(lines.join("\n")).then(()=>{
      showToast(lang==="en"?"✓ Order list copied":"✓ Lista copiada");
    });
  }

  function sendWhatsApp() {
    const date = new Date().toLocaleDateString(lang==="en"?"en-US":"es-US",{day:"numeric",month:"long"});
    const header = lang==="en" ? `🛒 *Order Guide — ${date}*` : `🛒 *Guía de pedidos — ${date}*`;
    const lines = [header, ""];
    Object.entries(bySupplier).forEach(([sup, its]) => {
      lines.push(`📦 *${sup}*`);
      its.forEach(i => {
        const par  = parseFloat(pars[i.id])||0;
        const oh   = parseFloat(onHand[i.id])||0;
        const need = Math.max(0, par - oh);
        lines.push(`  • ${i.name} — ${need} ${i.unit_purchase}`);
      });
      lines.push("");
    });
    window.open(`https://wa.me/?text=${encodeURIComponent(lines.join("\n"))}`, "_blank");
  }

  const needCount = orderList.length;

  return (
    <div style={{padding:20, display:"flex", flexDirection:"column", gap:14}}>

      {/* Order list summary banner */}
      {needCount > 0 && (
        <div style={{background:"rgba(200,49,43,0.05)", border:`1px solid rgba(200,49,43,0.2)`, borderRadius:10, padding:"12px 16px", display:"flex", alignItems:"center", gap:12}}>
          <i className="ti ti-shopping-cart" style={{fontSize:20, color:ACCENT, flexShrink:0}}/>
          <div style={{flex:1}}>
            <div style={{fontSize:13, fontWeight:700, color:ACCENT}}>
              {needCount} {lang==="en" ? `item${needCount!==1?"s":""} to order` : `ingrediente${needCount!==1?"s":""} por pedir`}
            </div>
            <div style={{fontSize:11, color:TEXT2, marginTop:2}}>
              {Object.keys(bySupplier).join(" · ")}
            </div>
          </div>
          <div style={{display:"flex", gap:6}}>
            <button style={g.btnS} onClick={copyOrderList} title={lang==="en"?"Copy":"Copiar"}>
              <i className="ti ti-copy" style={{fontSize:13}}/>{lang==="en"?"Copy":"Copiar"}
            </button>
            <button style={{...g.btnP, background:"#25D366"}} onClick={sendWhatsApp}>
              <i className="ti ti-brand-whatsapp" style={{fontSize:13}}/>WhatsApp
            </button>
          </div>
        </div>
      )}

      {/* Filters */}
      <div style={{display:"flex", gap:8, flexWrap:"wrap", alignItems:"center"}}>
        <input style={{...g.inp, flex:1, minWidth:160}} placeholder={lang==="en"?"Search ingredient...":"Buscar ingrediente..."} value={search} onChange={e=>setSearch(e.target.value)}/>
        <select style={{...g.sel, width:160}} value={fSup} onChange={e=>setFSup(e.target.value)}>
          {suppliers.map(s=><option key={s} value={s}>{s==="all"?(lang==="en"?"All suppliers":"Todos los proveedores"):s}</option>)}
        </select>
        <button style={{...g.btnS, background:showOrderOnly?"rgba(200,49,43,0.08)":"transparent", border:`1px solid ${showOrderOnly?ACCENT:BDR}`, color:showOrderOnly?ACCENT:TEXT2}} onClick={()=>setShowOrderOnly(v=>!v)}>
          <i className="ti ti-filter" style={{fontSize:13}}/>
          {lang==="en"?"Need to order":"Por pedir"}{showOrderOnly && ` (${needCount})`}
        </button>
      </div>

      {/* Column headers */}
      <div style={{display:"grid", gridTemplateColumns:window.innerWidth<768?"1fr 64px 64px 44px":"1fr 90px 90px 90px", gap:8, padding:"0 16px", fontSize:12, fontWeight:500, color:TEXT2}}>
        <span>{lang==="en"?"Ingredient / Supplier":"Ingrediente / Proveedor"}</span>
        <span style={{textAlign:"center"}}>{lang==="en"?"Par":"Par"}</span>
        <span style={{textAlign:"center"}}>{lang==="en"?"On hand":"En mano"}</span>
        <span style={{textAlign:"center", color:TEXT2}}>{lang==="en"?"To order":"Pedir"}</span>
      </div>

      {/* Ingredient rows */}
      {filtered.length === 0 && (
        <div style={{...g.card, padding:40, textAlign:"center", color:TEXT2}}>
          <i className="ti ti-clipboard-list" style={{fontSize:40, display:"block", marginBottom:10}}/>
          <div style={{fontSize:13, fontWeight:600}}>{lang==="en"?"No ingredients found":"Sin ingredientes"}</div>
          <div style={{fontSize:11, marginTop:4}}>{lang==="en"?"Add ingredients in the Ingredients section first":"Agrega ingredientes en la sección de Ingredientes primero"}</div>
        </div>
      )}

      {/* Group by supplier */}
      {[...new Set(filtered.map(i=>i.supplier||"—"))].sort().map(sup => {
        const supIngs = filtered.filter(i=>(i.supplier||"—")===sup);
        return (
          <div key={sup} style={g.card}>
            <div style={{padding:"12px 16px", borderBottom:`1px solid ${BDR}`, background:SURF, display:"flex", alignItems:"center", gap:8}}>
              <i className="ti ti-building-store" aria-hidden="true" style={{fontSize:17, color:ACCENT}}/>
              <span style={{fontSize:15, fontWeight:600, color:TEXT}}>{sup==="—"?(lang==="en"?"No supplier":"Sin proveedor"):sup}</span>
              {supIngs.filter(i=>needsOrder(i.id)).length > 0 && (
                <span style={{marginLeft:"auto", ...g.badge("err")}}>
                  {supIngs.filter(i=>needsOrder(i.id)).length} {lang==="en"?"to order":"por pedir"}
                </span>
              )}
            </div>
            <div style={{display:"flex", flexDirection:"column"}}>
              {supIngs.map((ing, idx) => {
                const par  = parseFloat(pars[ing.id])||0;
                const oh   = parseFloat(onHand[ing.id])||0;
                const need = par > 0 ? Math.max(0, par - oh) : 0;
                const isLow = needsOrder(ing.id);
                return (
                  <div key={ing.id} style={{display:"grid", gridTemplateColumns:window.innerWidth<768?"1fr 64px 64px 44px":"1fr 90px 90px 90px", gap:8, alignItems:"center", padding:"10px 16px", borderBottom:idx<supIngs.length-1?`1px solid ${BDR}`:"none"}}>
                    {/* Name */}
                    <div>
                      <div style={{fontSize:15, color:TEXT}}>{ing.name}</div>
                      <div style={{fontSize:12, color:TEXT2}}>{ing.unit_purchase}</div>
                    </div>
                    {/* Par */}
                    <input
                      type="text" inputMode="decimal"
                      aria-label={`Par: ${ing.name}`}
                      style={{...g.inp, textAlign:"center", fontSize:window.innerWidth<768?16:14, padding:"6px 8px", background:SURF2, border:"1px solid transparent", fontWeight:600}}
                      placeholder="—"
                      value={pars[ing.id]||""}
                      onChange={e=>setPar(ing.id, e.target.value)}
                    />
                    {/* On hand */}
                    <input
                      type="text" inputMode="decimal"
                      aria-label={`${lang==="en"?"On hand":"En mano"}: ${ing.name}`}
                      style={{...g.inp, textAlign:"center", fontSize:window.innerWidth<768?16:14, padding:"6px 8px", background:SURF2, border:"1px solid transparent", fontWeight:600}}
                      placeholder="0"
                      value={onHand[ing.id]||""}
                      onChange={e=>setOH(ing.id, e.target.value)}
                    />
                    {/* To order */}
                    <div style={{textAlign:"center", fontWeight:700, fontSize:15, color: need>0 ? ACCENT : FC_OK}}>
                      {par > 0 ? (need > 0 ? need : <i className="ti ti-check" style={{color:FC_OK}}/>) : <span style={{color:TEXT2, fontSize:11}}>—</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      {filtered.length > 0 && (
        <div style={{fontSize:10, color:TEXT2, textAlign:"center", paddingTop:4}}>
          {lang==="en"
            ? "Par levels are saved automatically. On-hand counts reset when you reload."
            : "Los niveles de par se guardan automáticamente. El conteo de mano se reinicia al recargar."}
        </div>
      )}
    </div>
  );
}

function ShoppingListOLD() {
  const { ingredients, lang, currency, unitSystem, setPendingShopping, shoppingSubmitted, setShoppingSubmitted, shoppingSubmittedBy, setShoppingSubmittedBy, currentUser } = useApp();
  const showToast = useToast();
  const _sdu = defaultUnits(unitSystem);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name:"", quantity:"", unit:_sdu.unit_purchase, supplier:"", customName:"" });
  const sf = (k,v) => setForm(x=>({...x,[k]:v}));
  const suppliers = [...new Set(ingredients.map(i=>i.supplier).filter(Boolean))];

  useEffect(()=>{
    async function load() {
      const rid = currentUser?.restaurant_id;
      const { data, error } = await supabase.from("shopping_list").select("*").eq("restaurant_id", rid).order("supplier").order("created_at");
      if (!error && data) {
        setItems(data);
        setPendingShopping(data.filter(i=>!i.checked).length);
      }
      setLoading(false);
    }
    load();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[]);

  // Agregar ítem a la lista

  async function addItem(overrideData) {
    const rid = currentUser?.restaurant_id;
    let entry;
    if (overrideData) {
      entry = overrideData;
    } else {
      const finalName = form.name==="__custom" ? (form.customName||"").trim() : form.name.trim();
      if (!finalName) return;
      entry = {
        name: finalName,
        quantity: form.quantity,
        unit: form.unit,
        supplier: form.supplier || (lang==="en"?"Other":"Otro"),
      };
    }
    const { data, error } = await supabase.from("shopping_list").insert({
      ...entry,
      checked: false,
      restaurant_id: rid,
    }).select().single();
    if (error) { alert("Error: "+error.message); return; }
    setItems(p=>{
      const newItems = [...p, data];
      setPendingShopping(newItems.filter(i=>!i.checked).length);
      return newItems;
    });
    if (!overrideData) {
      setForm({ name:"", quantity:"", unit:_sdu.unit_purchase, supplier:form.supplier, customName:"" });
      setShowForm(false);
    }
    showToast(lang==="en"?`✓ ${entry.name} added`:`✓ ${entry.name} agregado`);
    return data;
  }

  // Agregar todos los sugeridos de una vez

  async function toggle(id, checked) {
    await supabase.from("shopping_list").update({ checked: !checked }).eq("id", id);
    setItems(p=>{
      const newItems = p.map(i=>i.id===id?{...i,checked:!checked}:i);
      setPendingShopping(newItems.filter(i=>!i.checked).length);
      return newItems;
    });
  }

  async function remove(id) {
    await supabase.from("shopping_list").delete().eq("id", id);
    setItems(p=>{
      const newItems = p.filter(i=>i.id!==id);
      setPendingShopping(newItems.filter(i=>!i.checked).length);
      return newItems;
    });
  }

  async function clearChecked() {
    const checkedIds = items.filter(i=>i.checked).map(i=>i.id);
    if (checkedIds.length===0) return;
    await supabase.from("shopping_list").delete().in("id", checkedIds);
    setItems(p=>{
      const newItems = p.filter(i=>!i.checked);
      setPendingShopping(newItems.filter(i=>!i.checked).length);
      return newItems;
    });
  }

  // Copiar lista al portapapeles
  function copyList() {
    if (!items.length) return;
    const date = new Date().toLocaleDateString(lang==="en"?"en-US":"es", {day:"numeric",month:"long",year:"numeric"});
    const header = lang==="en"?`🛒 Shopping List — ${date}`:`🛒 Lista de compras — ${date}`;
    const grouped2 = {};
    items.filter(i=>!i.checked).forEach(i => {
      const sup = i.supplier || (lang==="en"?"Other":"Otro");
      if (!grouped2[sup]) grouped2[sup] = [];
      grouped2[sup].push(i);
    });
    const lines = [header, ""];
    Object.entries(grouped2).forEach(([sup, its]) => {
      lines.push(`📦 ${sup}`);
      its.forEach(i => lines.push(`  • ${i.name}${i.quantity?` — ${i.quantity} ${i.unit||""}`:""}`));
      lines.push("");
    });
    navigator.clipboard.writeText(lines.join("\n")).then(()=>{
      showToast(lang==="en"?"✓ List copied to clipboard":"✓ Lista copiada al portapapeles");
    });
  }

  // Enviar por WhatsApp
  function sendWhatsApp() {
    if (!items.length) return;
    const date = new Date().toLocaleDateString(lang==="en"?"en-US":"es", {day:"numeric",month:"long"});
    const pending = items.filter(i=>!i.checked);
    const header = lang==="en"?`🛒 *Shopping list — ${date}*`:`🛒 *Lista de compras — ${date}*`;
    const lines = [header, ""];
    const grouped2 = {};
    pending.forEach(i => {
      const sup = i.supplier || (lang==="en"?"Other":"Otro");
      if (!grouped2[sup]) grouped2[sup] = [];
      grouped2[sup].push(i);
    });
    Object.entries(grouped2).forEach(([sup, its]) => {
      lines.push(`📦 *${sup}*`);
      its.forEach(i => lines.push(`  • ${i.name}${i.quantity?` — ${i.quantity} ${i.unit||""}`:""}`));
      lines.push("");
    });
    const text = encodeURIComponent(lines.join("\n"));
    window.open(`https://wa.me/?text=${text}`, "_blank");
  }

  async function resetList() {
    const rid = currentUser?.restaurant_id;
    const { error } = await supabase.from("app_settings").update({
      shopping_submitted: false,
      shopping_submitted_by: "",
      shopping_submitted_at: null,
    }).eq("restaurant_id", rid);
    if (error) return;
    setShoppingSubmitted(false);
    setShoppingSubmittedBy("");
    showToast(lang==="en"?"List reset":"Lista reiniciada", "info");
  }

  // Group by supplier
  const grouped = {};
  items.forEach(item => {
    const sup = item.supplier || (lang==="en"?"Other":"Otro");
    if (!grouped[sup]) grouped[sup] = [];
    grouped[sup].push(item);
  });

  const checkedCount = items.filter(i=>i.checked).length;
  const pendingCount = items.length - checkedCount;

  return (
    <div style={{padding:20, display:"flex", flexDirection:"column", gap:14}}>


      {/* Header controls */}
      <div style={{display:"flex", gap:8, flexWrap:"wrap", alignItems:"center"}}>
        <button style={g.btnP} onClick={()=>setShowForm(v=>!v)}>
          <i className={`ti ${showForm?"ti-x":"ti-plus"}`}/>
          {showForm?(lang==="en"?"Cancel":"Cancelar"):(lang==="en"?"Add item":"Agregar ítem")}
        </button>
        {checkedCount>0&&<button style={g.btnD} onClick={clearChecked}>
          <i className="ti ti-trash"/>{lang==="en"?`Clear ${checkedCount} bought`:`Limpiar ${checkedCount} comprados`}
        </button>}
        {pendingCount > 0 && (
          <div style={{marginLeft:"auto", display:"flex", gap:6}}>
            <button style={g.btnS} onClick={copyList} title={lang==="en"?"Copy to clipboard":"Copiar al portapapeles"}>
              <i className="ti ti-copy" style={{fontSize:13}}/>{lang==="en"?"Copy":"Copiar"}
            </button>
            <button style={{...g.btnP, background:"#25D366"}} onClick={sendWhatsApp}>
              <i className="ti ti-brand-whatsapp" style={{fontSize:14}}/>{lang==="en"?"Send via WhatsApp":"Enviar por WhatsApp"}
            </button>
          </div>
        )}
      </div>

      {/* Add form */}
      {showForm&&<div style={{...g.card, padding:16, display:"flex", flexDirection:"column", gap:12}}>
        <div style={{fontSize:13, fontWeight:700}}>{lang==="en"?"New item":"Nuevo ítem"}</div>
        <div style={{display:"flex", gap:10, flexWrap:"wrap"}}>
          <div style={{flex:2, minWidth:150, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Ingredient":"Ingrediente"}</label>
            <select style={{...g.sel, width:"100%"}} value={form.name} onChange={e=>{
              const selected = ingredients.find(i=>i.name===e.target.value);
              sf("name", e.target.value);
              if (selected) {
                sf("unit", selected.unit_purchase||selected.unit_use||_sdu.unit_purchase);
                sf("supplier", selected.supplier||"");
              }
            }}>
              <option value="">{lang==="en"?"— Select ingredient —":"— Seleccionar ingrediente —"}</option>
              {[...ingredients].sort((a,b)=>a.name.localeCompare(b.name)).map(i=>(
                <option key={i.id} value={i.name}>{i.name}</option>
              ))}
              <option value="__custom">{lang==="en"?"Write manually...":"Escribir manualmente..."}</option>
            </select>
          </div>
          {form.name==="__custom"&&<div style={{flex:2, minWidth:150, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Item name":"Nombre del ítem"}</label>
            <input style={g.inp} placeholder={lang==="en"?"e.g. Paper bags":"ej. Bolsas de papel"} value={form.customName||""} onChange={e=>setForm(x=>({...x,customName:e.target.value}))} onKeyDown={e=>e.key==="Enter"&&addItem()}/>
          </div>}
          <div style={{width:80, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Qty":"Cantidad"}</label>
            <input style={g.inp} placeholder="0" value={form.quantity} onChange={e=>sf("quantity",e.target.value)}/>
          </div>
          <div style={{width:90, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Unit":"Unidad"}</label>
            <select style={{...g.sel, width:"100%"}} value={form.unit} onChange={e=>sf("unit",e.target.value)}>
              {getUnits(lang).map(u=><option key={u}>{u}</option>)}
            </select>
          </div>
          <div style={{flex:1, minWidth:130, display:"flex", flexDirection:"column", gap:4}}>
            <label style={g.lbl}>{lang==="en"?"Supplier":"Proveedor"}</label>
            <select style={{...g.sel, width:"100%"}} value={form.supplier} onChange={e=>sf("supplier",e.target.value)}>
              <option value="">{lang==="en"?"— Select —":"— Seleccionar —"}</option>
              {suppliers.map(s=><option key={s} value={s}>{s}</option>)}
              <option value={lang==="en"?"Other":"Otro"}>{lang==="en"?"Other":"Otro"}</option>
            </select>
          </div>
        </div>
        <button style={{...g.btnP, alignSelf:"flex-start"}} onClick={()=>addItem()}>
          <i className="ti ti-check"/>{lang==="en"?"Add to list":"Agregar a la lista"}
        </button>
      </div>}

      {/* Loading */}
      {loading&&<div style={{textAlign:"center", padding:30, color:TEXT2}}>
        <i className="ti ti-loader" style={{fontSize:24, display:"block", marginBottom:8}}/>
        {lang==="en"?"Loading...":"Cargando..."}
      </div>}

      {/* Empty state */}
      {!loading&&items.length===0&&(
        <div style={{...g.card, padding:40, textAlign:"center"}}>
          <i className="ti ti-shopping-cart" style={{fontSize:44, color:TEXT2, display:"block", marginBottom:12}}/>
          <div style={{fontSize:14, fontWeight:600, marginBottom:6}}>
            {lang==="en"?"Your shopping list is empty":"Tu lista de compras está vacía"}
          </div>
          <div style={{fontSize:11, color:TEXT2, marginBottom:16}}>
            {lang==="en"?"Add items using the button above":"Agrega ítems usando el botón de arriba"}
          </div>
          <button style={g.btnP} onClick={()=>setShowForm(true)}><i className="ti ti-plus"/>{lang==="en"?"Add first item":"Agregar primer ítem"}</button>
        </div>
      )}

      {/* Grouped by supplier */}
      {!loading&&Object.entries(grouped).map(([supplier, supItems])=>(
        <div key={supplier} style={g.card}>
          <div style={{padding:"10px 14px", borderBottom:`1px solid ${BDR}`, display:"flex", justifyContent:"space-between", alignItems:"center", background:SURF2}}>
            <span style={{fontSize:12, fontWeight:700, color:ACCENT}}>
              <i className="ti ti-building-store" style={{marginRight:6}}/>{supplier}
            </span>
            <span style={{fontSize:10, color:TEXT2}}>{supItems.filter(i=>!i.checked).length} {lang==="en"?"pending":"pendientes"}</span>
          </div>
          <div style={{display:"flex", flexDirection:"column"}}>
            {supItems.map(item=>(
              <div key={item.id} style={{display:"flex", alignItems:"center", gap:12, padding:"10px 14px", borderBottom:`1px solid ${BDR}`, opacity:item.checked?0.5:1, transition:"opacity 0.2s"}}>
                {/* Checkbox */}
                <div style={{width:20, height:20, borderRadius:6, border:`2px solid ${item.checked?ACCENT:BDR}`, background:item.checked?"rgba(200,49,43,0.10)":"transparent", display:"flex", alignItems:"center", justifyContent:"center", cursor:"pointer", flexShrink:0}} onClick={()=>toggle(item.id, item.checked)}>
                  {item.checked&&<i className="ti ti-check" style={{fontSize:11, color:ACCENT}}/>}
                </div>
                {/* Item info */}
                <div style={{flex:1}}>
                  <div style={{fontSize:13, fontWeight:500, textDecoration:item.checked?"line-through":"none", color:item.checked?TEXT2:TEXT}}>{item.name}</div>
                  {(item.quantity||item.unit)&&<div style={{fontSize:11, color:TEXT2}}>{item.quantity} {item.unit}</div>}
                </div>
                {/* Delete */}
                <button style={{...g.btnD, padding:"4px 8px"}} onClick={()=>remove(item.id)}>
                  <i className="ti ti-trash" style={{fontSize:12}}/>
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}

      {/* Footer resumen */}
      {!loading && items.length > 0 && (
        <div style={{fontSize:11, color:TEXT2, textAlign:"center", padding:"4px 0"}}>
          {pendingCount} {lang==="en"?"pending":"pendientes"} · {checkedCount} {lang==="en"?"checked off":"comprados"}
          {checkedCount > 0 && <span style={{marginLeft:8, color:ACCENT, cursor:"pointer", fontWeight:600}} onClick={clearChecked}> — {lang==="en"?"clear bought":"limpiar comprados"}</span>}
        </div>
      )}
    </div>
  );
}

// ─── SALES (Ventas) ──────────────────────────────────────────────────────────
// Sales come in as a report file from any POS (Square or other), or as a total typed by hand.
// Only totals and a per-dish summary are saved (table sales_reports, _workspace/sql/04).
// Customer names, emails, card digits and transaction IDs in the file are never stored.

// Header names that identify each column. First match wins, so the most specific go first.
const SALES_COLS = {
  item:  [/^item( name)?$/, /^menu item$/, /^product( name)?$/, /^producto$/, /^art[ií]culo$/, /^plato$/, /^name$/, /^nombre$/, /^description$/, /^descripci[oó]n$/],
  qty:   [/^qty$/, /^quantity$/, /^cantidad$/, /^items? sold$/, /^units? sold$/, /^sold$/, /^vendidos?$/, /^count$/],
  net:   [/^net sales$/, /^ventas netas$/, /^net amount$/, /^net total$/, /^total neto$/, /^net$/, /^neto$/],
  gross: [/^gross sales$/, /^ventas brutas$/, /^gross$/, /^total sales$/, /^sales$/, /^ventas$/, /^amount$/, /^importe$/, /^total$/],
  disc:  [/^discounts?( & comps)?$/, /^descuentos?$/],
  date:  [/^date$/, /^fecha$/, /^business date$/, /^day$/, /^d[ií]a$/],
  cat:   [/^category$/, /^categor[ií]a$/],
};
const SALES_TOTAL_ROW = /^(total|totals|grand total|subtotal|total general|totales)$/i;

// CSV with quoted fields (fields may contain commas and line breaks). Detects , ; or tab.
function parseCSV(text) {
  text = text.replace(/^\uFEFF/, "");
  const first = text.split(/\r?\n/, 1)[0] || "";
  const count = (ch) => first.split(ch).length;
  const delim = [",", ";", "\t"].sort((a, b) => count(b) - count(a))[0];
  const rows = []; let row = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(x => String(x).trim() !== ""));
}

// "$1,234.50", "(12.49)", "-$2.26", "1.234,50", 12.5 → number (NaN when it isn't a number)
function parseMoney(v) {
  if (typeof v === "number") return v;
  let s = String(v ?? "").trim();
  if (!s) return NaN;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /^[^\d]*-/.test(s);
  s = s.replace(/[^\d.,]/g, "");
  if (!s) return NaN;
  const lastDot = s.lastIndexOf("."), lastComma = s.lastIndexOf(",");
  if (lastComma > lastDot) {
    // comma is the decimal mark only when it is followed by 1-2 digits (1.234,50 / 12,5)
    s = /,\d{1,2}$/.test(s) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else s = s.replace(/,/g, "");
  const n = parseFloat(s);
  return isNaN(n) ? NaN : (neg ? -n : n);
}

// A date cell → "YYYY-MM-DD" (or null). US order (month/day) unless the first number is > 12.
function parseDateCell(v) {
  if (v instanceof Date && !isNaN(v)) return v.toISOString().slice(0, 10);
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/);
  if (m) {
    let a = +m[1], b = +m[2], y = +m[3];
    if (y < 100) y += 2000;
    let mo = a, d = b;
    if (a > 12 && b <= 12) { mo = b; d = a; }
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  }
  return null;
}

// First and last day of the month of an ISO date.
function monthBounds(iso) {
  const [y, m] = iso.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return [`${y}-${String(m).padStart(2, "0")}-01`, `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`];
}

// Period from the dates found: one month → the whole month; otherwise first to last date.
function salesPeriodFromDates(dates) {
  const ds = dates.filter(Boolean).sort();
  if (!ds.length) return ["", ""];
  const a = ds[0], b = ds[ds.length - 1];
  if (a.slice(0, 7) === b.slice(0, 7)) return monthBounds(a);
  return [a, b];
}

function guessSalesCol(headers, key) {
  const norm = headers.map(h => String(h ?? "").trim().toLowerCase());
  for (const re of SALES_COLS[key]) { const i = norm.findIndex(h => re.test(h)); if (i >= 0) return i; }
  return -1;
}

// Reads a 2D array of cells and works out what kind of report it is.
//   summary: one row per metric (e.g. Square "Sales summary"): uses the "Net sales" row.
//   table:   one row per sale or per dish, with a header row: columns are guessed, user can change them.
function analyzeSalesRows(rows, fileName) {
  const label = (r) => String(r[0] ?? "").trim().toLowerCase();
  const sumRow = (re) => {
    const r = rows.find(x => re.test(label(x)));
    if (!r) return null;
    const nums = r.slice(1).map(parseMoney).filter(n => !isNaN(n));
    return nums.length ? nums.reduce((s, n) => s + n, 0) : null;
  };
  const net = sumRow(/^(net sales|ventas netas)$/);
  if (net != null) {
    const headerDates = (rows[0] || []).map(parseDateCell);
    let [start, end] = salesPeriodFromDates(headerDates);
    if (!start) [start, end] = salesPeriodFromName(fileName);
    return { mode: "summary", net, gross: sumRow(/^(gross sales|ventas brutas)$/), disc: sumRow(/^(discounts( & comps)?|descuentos)$/), start, end };
  }
  // Header row: the first row with 3+ filled cells that names a sales or item column.
  let h = rows.findIndex(r => r.filter(x => String(x ?? "").trim()).length >= 3 && (guessSalesCol(r, "item") >= 0 || guessSalesCol(r, "net") >= 0 || guessSalesCol(r, "gross") >= 0));
  if (h < 0) h = 0;
  const headers = (rows[h] || []).map(x => String(x ?? "").trim());
  const net_i = guessSalesCol(headers, "net");
  const map = {
    item: guessSalesCol(headers, "item"),
    qty:  guessSalesCol(headers, "qty"),
    net:  net_i >= 0 ? net_i : guessSalesCol(headers, "gross"),
    date: guessSalesCol(headers, "date"),
    cat:  guessSalesCol(headers, "cat"),
  };
  return { mode: "table", headerIdx: h, headers, data: rows.slice(h + 1), map };
}

function salesPeriodFromName(name) {
  const m = String(name || "").match(/(\d{4}-\d{2}-\d{2})\D+(\d{4}-\d{2}-\d{2})/);
  return m ? [m[1], m[2]] : ["", ""];
}

// Adds up the table rows with the chosen columns.
function summarizeSalesTable(data, map) {
  const byItem = {}; let net = 0; let rowsUsed = 0; const dates = [];
  for (const r of data) {
    const name = map.item >= 0 ? String(r[map.item] ?? "").trim() : "";
    if (map.item >= 0 && (!name || SALES_TOTAL_ROW.test(name))) continue;
    const amount = map.net >= 0 ? parseMoney(r[map.net]) : NaN;
    if (isNaN(amount)) continue;
    const qtyRaw = map.qty >= 0 ? parseMoney(r[map.qty]) : NaN;
    const qty = isNaN(qtyRaw) ? 1 : qtyRaw;
    net += amount; rowsUsed++;
    if (map.date >= 0) dates.push(parseDateCell(r[map.date]));
    if (name) {
      const k = name.toLowerCase();
      if (!byItem[k]) byItem[k] = { name, category: map.cat >= 0 ? String(r[map.cat] ?? "").trim() : "", qty: 0, net: 0 };
      byItem[k].qty += qty; byItem[k].net += amount;
    }
  }
  const items = Object.values(byItem)
    .map(i => ({ ...i, qty: Math.round(i.qty * 100) / 100, net: Math.round(i.net * 100) / 100 }))
    .sort((a, b) => b.net - a.net);
  return { net: Math.round(net * 100) / 100, items, rowsUsed, dates };
}

function loadXLSXLib() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    s.onload = () => resolve(window.XLSX);
    s.onerror = () => reject(new Error("xlsx"));
    document.head.appendChild(s);
  });
}

async function readSalesFile(file) {
  const name = file.name || "";
  if (/\.(xlsx|xls)$/i.test(name)) {
    const XLSX = await loadXLSXLib();
    const wb = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: true });
    const ws = wb.Sheets[wb.SheetNames[0]];
    return XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" })
      .filter(r => r.some(x => String(x).trim() !== ""));
  }
  return parseCSV(await file.text());
}

// ─── MENU ENGINEERING (inside Sales) ─────────────────────────────────────────
// Classic Kasavana–Smith matrix. A dish is "popular" when its share of dishes sold is at least
// 70% of an even share (0.7 ÷ number of dishes), and "high margin" when its contribution margin
// (average selling price from the POS − recipe cost per portion) is at least the menu's
// weighted average margin.
const normPos = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const ME_CLASSES = {
  star:  { icon: "ti-star",        color: FC_OK,     bg: "rgba(15,123,15,0.10)",
           es: "Estrella",           en: "Star",
           tipEs: "Se venden mucho y dejan buen margen. Cuida la calidad y el precio, y tenlos bien a la vista.",
           tipEn: "Sell well and earn well. Protect quality and price, and keep them easy to find." },
  horse: { icon: "ti-horse",       color: FC_WARN,   bg: "rgba(157,93,0,0.10)",
           es: "Caballo de batalla", en: "Plowhorse",
           tipEs: "Se venden mucho pero dejan poco. Sube un poco el precio o baja el costo de la porción.",
           tipEn: "Sell well but earn little. Raise the price a little or lower the portion cost." },
  puzzle:{ icon: "ti-puzzle",      color: "#0062CC", bg: "rgba(0,98,204,0.10)",
           es: "Enigma",             en: "Puzzle",
           tipEs: "Dejan buen margen pero se venden poco. Promociónalos, mejora el nombre o la foto, o muévelos en el menú.",
           tipEn: "Earn well but sell little. Promote them, improve the name or photo, or move them on the menu." },
  dog:   { icon: "ti-thumb-down",  color: FC_ERR,    bg: "rgba(196,43,28,0.10)",
           es: "Perro",              en: "Dog",
           tipEs: "Se venden poco y dejan poco. Piensa en quitarlos o rehacerlos.",
           tipEn: "Sell little and earn little. Consider removing or reworking them." },
};

function MenuEngineering({ report, money, isMobile, fc }) {
  const { lang, currentUser, recipes, ingredients } = useApp();
  const en = lang === "en";
  const rid = currentUser?.restaurant_id;
  const canEdit = currentUser?.role === "admin" || currentUser?.permissions?.sales === "edit";
  const [maps, setMaps] = useState({});          // normalized POS name -> {recipe_id, ignored}
  const [mapMissing, setMapMissing] = useState(false);
  const [showLinks, setShowLinks] = useState(false);

  useEffect(() => {
    supabase.from("sales_item_map").select("pos_name,recipe_id,ignored").eq("restaurant_id", rid).then(({ data, error }) => {
      if (error) { setMapMissing(true); return; }
      const m = {};
      (data || []).forEach(r => { m[r.pos_name] = { recipe_id: r.recipe_id, ignored: r.ignored }; });
      setMaps(m);
    });
  }, [rid]);

  const dishes = recipes.filter(r => r.recipe_type !== "prep" && !r.is_subrecipe);
  const byNorm = {};
  dishes.forEach(r => { const k = normPos(r.name); if (k && !byNorm[k]) byNorm[k] = r; });

  // Which recipe each POS line is: saved link first, then an exact name match.
  const items = (Array.isArray(report.items) ? report.items : []).filter(it => (parseFloat(it.qty) || 0) > 0);
  const resolve = (name) => {
    const k = normPos(name);
    const m = maps[k];
    if (m) {
      if (m.ignored) return { status: "ignored" };
      const r = dishes.find(d => String(d.id) === String(m.recipe_id));
      if (r) return { status: "linked", recipe: r };
    }
    if (byNorm[k]) return { status: "auto", recipe: byNorm[k] };
    return { status: "none" };
  };
  const lines = items.map(it => ({ ...it, ...resolve(it.name) }));
  const unlinked = lines.filter(l => l.status === "none");

  // Group POS lines by recipe (two POS names can be the same dish).
  const agg = {};
  lines.filter(l => l.recipe).forEach(l => {
    const a = agg[l.recipe.id] || (agg[l.recipe.id] = { recipe: l.recipe, qty: 0, net: 0, names: [] });
    a.qty += parseFloat(l.qty) || 0;
    a.net += parseFloat(l.net) || 0;
    a.names.push(l.name);
  });
  const rowsAll = Object.values(agg).map(a => {
    const cost = calcRecipe(a.recipe, ingredients, recipes).cpp;
    const price = a.qty > 0 ? a.net / a.qty : 0;
    return { ...a, cost, price, cm: price - cost, noCost: !(cost > 0) };
  });
  const rows = rowsAll.filter(r => !r.noCost && r.price > 0);
  const noCost = rowsAll.filter(r => r.noCost || !(r.price > 0));
  const totalQty = rows.reduce((s, r) => s + r.qty, 0);
  const avgCm = totalQty > 0 ? rows.reduce((s, r) => s + r.cm * r.qty, 0) / totalQty : 0;
  const popLine = rows.length ? 0.7 / rows.length : 0;
  rows.forEach(r => {
    r.mix = totalQty > 0 ? r.qty / totalQty : 0;
    const pop = r.mix >= popLine, high = r.cm >= avgCm;
    r.cls = pop && high ? "star" : pop ? "horse" : high ? "puzzle" : "dog";
  });
  rows.sort((a, b) => b.cm * b.qty - a.cm * a.qty);

  // ── Theoretical vs real food cost ──
  // Theoretical = what the linked dishes should have cost by their recipes (current recipe costs),
  // as a share of what those same dishes sold for. Real = the period's food cost from inventory + invoices.
  const costed = rowsAll.filter(r => r.cost > 0 && r.qty > 0);
  const theoCost = costed.reduce((s, r) => s + r.cost * r.qty, 0);
  const theoNet = costed.reduce((s, r) => s + r.net, 0);
  const theoPct = theoNet > 0 ? (theoCost / theoNet) * 100 : null;
  const reportNet = parseFloat(report.net_sales) || items.reduce((s, it) => s + (parseFloat(it.net) || 0), 0);
  const coverage = reportNet > 0 ? theoNet / reportNet : 0;
  const realPct = fc && fc.pct != null ? fc.pct : null;
  const gapPts = theoPct != null && realPct != null ? realPct - theoPct : null;
  const gapMoney = gapPts != null && fc ? (gapPts / 100) * fc.net : null;
  const gapLevel = gapPts == null ? null : coverage < 0.6 ? "low" : gapPts <= 2 ? "ok" : gapPts <= 5 ? "warn" : "bad";
  const GAP = {
    low:  { color: TEXT2,   icon: "ti-link-off", es: "Faltan platos por enlazar", en: "Too few dishes linked",
            tipEs: `Solo el ${(coverage * 100).toFixed(0)}% de tus ventas está enlazado a recetas, y el real incluye todo lo que compraste. Enlaza más artículos antes de sacar conclusiones de esta diferencia.`,
            tipEn: `Only ${(coverage * 100).toFixed(0)}% of your sales is linked to recipes, and the real number includes everything you bought. Link more items before drawing conclusions from this gap.` },
    ok:   { color: FC_OK,   icon: "ti-circle-check", es: "Muy bien", en: "On track",
            tipEs: "Lo que gastaste está muy cerca de lo que dicen tus recetas.", tipEn: "What you spent is very close to what your recipes say." },
    warn: { color: FC_WARN, icon: "ti-alert-triangle", es: "Revisar", en: "Check it",
            tipEs: "Se está yendo algo de dinero. Revisa porciones, desperdicio y que las recetas estén al día.", tipEn: "Some money is slipping. Check portions, waste and that recipes are up to date." },
    bad:  { color: FC_ERR,  icon: "ti-alert-octagon", es: "Alto", en: "High",
            tipEs: "Gastas bastante más de lo que dicen tus recetas: porciones grandes, desperdicio sin anotar, robo, errores de inventario o recetas incompletas.", tipEn: "You spend well above what your recipes say: large portions, unlogged waste, theft, inventory errors or incomplete recipes." },
  };

  async function setLink(name, value) {
    const k = normPos(name);
    const rec = value === "ignore" ? { recipe_id: null, ignored: true } : value ? { recipe_id: value, ignored: false } : null;
    setMaps(p => { const n = { ...p }; if (rec) n[k] = rec; else delete n[k]; return n; });
    if (mapMissing) return;
    const res = rec
      ? await supabase.from("sales_item_map").upsert({ restaurant_id: rid, pos_name: k, ...rec, updated_at: new Date().toISOString() }, { onConflict: "restaurant_id,pos_name" })
      : await supabase.from("sales_item_map").delete().eq("restaurant_id", rid).eq("pos_name", k);
    if (res.error) setMapMissing(true);
  }

  const secHead = { fontSize: 13, color: TEXT2, textTransform: "uppercase", letterSpacing: 0.3, margin: "0 0 6px 16px" };
  const group = { background: SURF, borderRadius: 12, overflow: "hidden", border: `1px solid ${BDR}` };
  const sep = (left) => <span aria-hidden="true" style={{ position: "absolute", left, right: 0, top: 0, height: 1, background: BDR }}/>;
  const row = { position: "relative", display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "10px 16px" };
  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const badge = (cls) => {
    const c = ME_CLASSES[cls];
    return <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 12, fontWeight: 600, color: c.color, background: c.bg, borderRadius: 99, padding: "3px 9px", whiteSpace: "nowrap" }}>
      <i className={`ti ${c.icon}`} aria-hidden="true" style={{ fontSize: 13 }}/>{en ? c.en : c.es}</span>;
  };
  const linkedCount = lines.length - unlinked.length;

  const barMax = Math.max(35, (theoPct || 0) * 1.15, (realPct || 0) * 1.15);
  const bar = (label, sub, pct, color) => (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
        <span style={{ fontSize: 14, color: TEXT, flex: 1 }}>{label} <span style={{ fontSize: 12, color: TEXT2 }}>{sub}</span></span>
        <span style={{ fontSize: 22, fontWeight: 700, color: TEXT }}>{pct == null ? "—" : `${pct.toFixed(1)}%`}</span>
      </div>
      <div style={{ position: "relative", height: 10, background: SURF2, borderRadius: 99 }}>
        {pct != null && <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${Math.min(100, (pct / barMax) * 100)}%`, background: color, borderRadius: 99 }}/>}
        <div title={en ? "Target 30%" : "Meta 30%"} style={{ position: "absolute", left: `${(30 / barMax) * 100}%`, top: -3, bottom: -3, width: 2, background: TEXT2, opacity: 0.5, borderRadius: 1 }}/>
      </div>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 22 }}>
      {theoPct != null && (
        <div>
          <h2 style={secHead}>{en ? "Theoretical vs real food cost" : "Food cost teórico contra real"}</h2>
          <div style={{ ...group, padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
            {bar(en ? "Theoretical" : "Teórico", en ? "· what your recipes say" : "· lo que dicen tus recetas", theoPct, "#8E8E93")}
            {bar(fc && !fc.complete ? (en ? "Real (estimate)" : "Real (estimado)") : (en ? "Real" : "Real"), en ? "· inventory + invoices" : "· inventario + facturas", realPct, realPct == null ? TEXT2 : realPct <= 30 ? FC_OK : realPct <= 40 ? FC_WARN : FC_ERR)}
            <div style={{ fontSize: 11, color: TEXT2, marginTop: -6 }}>{en ? "The gray tick marks the 30% target." : "La rayita gris marca la meta de 30%."}</div>
            {gapPts != null && (
              <div style={{ borderTop: `1px solid ${BDR}`, paddingTop: 12, display: "flex", gap: 12, alignItems: "flex-start" }}>
                <i className={`ti ${GAP[gapLevel].icon}`} aria-hidden="true" style={{ fontSize: 22, color: GAP[gapLevel].color, marginTop: 1 }}/>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 600, color: TEXT }}>
                    <span style={{ color: GAP[gapLevel].color }}>{en ? GAP[gapLevel].en : GAP[gapLevel].es}</span>
                    {" · "}
                    {gapPts >= 0
                      ? (en ? `${gapPts.toFixed(1)} points above, about ${money(gapMoney)} this period` : `${gapPts.toFixed(1)} puntos por encima, unos ${money(gapMoney)} en el período`)
                      : (en ? `${Math.abs(gapPts).toFixed(1)} points below the theoretical` : `${Math.abs(gapPts).toFixed(1)} puntos por debajo del teórico`)}
                  </div>
                  <div style={{ fontSize: 13, color: TEXT2, lineHeight: 1.5, marginTop: 2 }}>
                    {gapPts >= 0 || gapLevel === "low" ? (en ? GAP[gapLevel].tipEn : GAP[gapLevel].tipEs)
                      : (en ? "Real below theoretical usually means a missing invoice, an inventory count that is too high, or recipes that use more than you really serve."
                            : "Real por debajo del teórico suele significar una factura que falta, un conteo de inventario alto, o recetas que llevan más de lo que de verdad sirves.")}
                  </div>
                </div>
              </div>
            )}
            {realPct == null && <div style={{ fontSize: 13, color: TEXT2 }}>{en ? "Add invoices or inventory counts for this period to compare." : "Agrega facturas o conteos de inventario de este período para comparar."}</div>}
          </div>
          <div style={{ fontSize: 12, color: TEXT2, lineHeight: 1.5, margin: "8px 16px 0" }}>
            {en
              ? `Theoretical: ${money(theoCost)} of recipe cost for ${money(theoNet)} of dishes sold, using today's recipe costs. Based on ${costed.length} linked ${costed.length === 1 ? "dish" : "dishes"}, ${(coverage * 100).toFixed(0)}% of the period's sales.`
              : `Teórico: ${money(theoCost)} de costo de recetas por ${money(theoNet)} en platos vendidos, con los costos de hoy de tus recetas. Basado en ${costed.length} ${costed.length === 1 ? "plato enlazado" : "platos enlazados"}, el ${(coverage * 100).toFixed(0)}% de las ventas del período.`}
          </div>
          {(coverage < 0.9 || (fc && !fc.complete) || (fc && fc.invs.length === 0)) && (
            <div style={{ fontSize: 12, color: FC_WARN, margin: "6px 16px 0", display: "flex", gap: 6, alignItems: "flex-start", lineHeight: 1.5 }}>
              <i className="ti ti-alert-triangle" aria-hidden="true" style={{ marginTop: 2 }}/>
              <span>{[
                coverage < 0.9 ? (en ? "Link the remaining sold items for a more exact theoretical." : "Enlaza los artículos que faltan para un teórico más exacto.") : null,
                fc && fc.invs.length === 0 ? (en ? "There are no invoices in this period, so the real number is too low." : "No hay facturas en este período, así que el real sale demasiado bajo.") : null,
                fc && !fc.complete ? (en ? "Without an opening and a closing inventory count, the real number is only an estimate." : "Sin conteo de inventario al inicio y al final, el real es solo un estimado.") : null,
              ].filter(Boolean).join(" ")}</span>
            </div>
          )}
        </div>
      )}

    <div>
      <h2 style={secHead}>{en ? "Menu engineering" : "Ingeniería de menú"}</h2>

      {mapMissing && (
        <div style={{ ...group, padding: "12px 16px", marginBottom: 10, fontSize: 13, color: TEXT, lineHeight: 1.5, display: "flex", gap: 10 }}>
          <i className="ti ti-database-exclamation" aria-hidden="true" style={{ fontSize: 18, color: FC_WARN }}/>
          <span>{en ? "Links you choose are not saved yet: run 09-enlaces-ventas-recetas.sql once in Supabase. Dishes with the same name as a recipe are linked anyway."
                    : "Los enlaces que elijas todavía no se guardan: corre una vez 09-enlaces-ventas-recetas.sql en Supabase. Los platos que se llaman igual que una receta se enlazan de todos modos."}</span>
        </div>
      )}

      {/* Link status */}
      <div style={{ ...group, marginBottom: 14 }}>
        <div style={{ ...row, flexWrap: "wrap" }}>
          <i className={`ti ${unlinked.length ? "ti-link-off" : "ti-link"}`} aria-hidden="true" style={{ fontSize: 18, color: unlinked.length ? FC_WARN : FC_OK }}/>
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontSize: 14, color: TEXT, fontWeight: 500 }}>
              {en ? `${linkedCount} of ${lines.length} sold items linked to a recipe` : `${linkedCount} de ${lines.length} artículos vendidos enlazados a una receta`}
            </div>
            <div style={{ fontSize: 12, color: TEXT2, marginTop: 2 }}>
              {unlinked.length
                ? (en ? `${unlinked.length} not linked yet; they are left out of the analysis.` : `${unlinked.length} sin enlazar; no cuentan en el análisis.`)
                : (en ? "Every sold item is linked or marked as not a dish." : "Todos los artículos están enlazados o marcados como no-plato.")}
            </div>
          </div>
          {canEdit && <button style={g.btnS} onClick={() => setShowLinks(v => !v)} aria-expanded={showLinks}>
            <i className={`ti ${showLinks ? "ti-chevron-up" : "ti-link"}`} aria-hidden="true"/>{showLinks ? (en ? "Close" : "Cerrar") : (en ? "Link items" : "Enlazar")}
          </button>}
        </div>
        {showLinks && lines.slice().sort((a, b) => (a.status === "none" ? 0 : 1) - (b.status === "none" ? 0 : 1) || a.name.localeCompare(b.name)).map(l => {
          const k = normPos(l.name);
          const saved = maps[k];
          const value = saved ? (saved.ignored ? "ignore" : String(saved.recipe_id)) : (l.status === "auto" ? String(l.recipe.id) : "");
          return (
            <div key={l.name} style={{ ...row, flexWrap: isMobile ? "wrap" : "nowrap", gap: isMobile ? 6 : 12 }}>{sep(16)}
              <div style={{ flex: 1, minWidth: 140 }}>
                <div style={{ fontSize: 14, color: TEXT }}>{l.name}</div>
                <div style={{ fontSize: 12, color: l.status === "none" ? FC_WARN : TEXT2 }}>
                  {l.status === "none" ? (en ? "Not linked" : "Sin enlazar") : l.status === "auto" ? (en ? "Same name as the recipe" : "Mismo nombre que la receta") : l.status === "ignored" ? (en ? "Not a menu dish" : "No es un plato") : (en ? "Linked" : "Enlazado")}
                  {` · ${parseFloat(l.qty) || 0} ${en ? "sold" : "vendidos"}`}
                </div>
              </div>
              <select aria-label={(en ? "Recipe for " : "Receta para ") + l.name} style={{ ...g.sel, width: isMobile ? "100%" : 240 }}
                value={value} onChange={e => setLink(l.name, e.target.value)}>
                <option value="">{en ? "— Choose recipe —" : "— Elegir receta —"}</option>
                {dishes.slice().sort((a, b) => a.name.localeCompare(b.name)).map(d => <option key={d.id} value={String(d.id)}>{d.name}</option>)}
                <option value="ignore">{en ? "Not a menu dish (leave out)" : "No es un plato del menú (no contar)"}</option>
              </select>
            </div>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <div style={{ ...group, padding: 16, fontSize: 13, color: TEXT2, lineHeight: 1.5 }}>
          {en ? "Link the sold items to your recipes to see which dishes earn the most." : "Enlaza los artículos vendidos con tus recetas para ver qué platos te dejan más."}
        </div>
      ) : (<>
        {/* The four groups */}
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 10, marginBottom: 14 }}>
          {["star", "horse", "puzzle", "dog"].map(cls => {
            const c = ME_CLASSES[cls];
            const list = rows.filter(r => r.cls === cls);
            return (
              <div key={cls} style={{ ...group, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ width: 30, height: 30, borderRadius: 8, background: c.bg, color: c.color, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                    <i className={`ti ${c.icon}`} aria-hidden="true" style={{ fontSize: 17 }}/>
                  </span>
                  <span style={{ fontSize: 15, fontWeight: 600, color: TEXT, flex: 1 }}>{en ? c.en : c.es}</span>
                  <span style={{ fontSize: 20, fontWeight: 700, color: c.color }}>{list.length}</span>
                </div>
                <div style={{ fontSize: 12, color: TEXT2, lineHeight: 1.45 }}>{en ? c.tipEn : c.tipEs}</div>
                {list.length > 0 && <div style={{ fontSize: 13, color: TEXT, lineHeight: 1.45 }}>{list.map(r => r.recipe.name).join(", ")}</div>}
              </div>
            );
          })}
        </div>

        {/* Per dish */}
        <div style={group}>
          {!isMobile && (
            <div style={{ display: "grid", gridTemplateColumns: "minmax(0,2fr) 0.7fr 0.9fr 0.8fr 0.8fr 0.7fr minmax(160px,1.3fr)", gap: 8, padding: "10px 16px", fontSize: 12, color: TEXT2, background: "#F7F7FA", borderBottom: `1px solid ${BDR}` }}>
              <span>{en ? "Dish" : "Plato"}</span>
              <span style={{ textAlign: "right" }}>{en ? "Sold" : "Vendidos"}</span>
              <span style={{ textAlign: "right" }}>{en ? "Avg. price" : "Precio prom."}</span>
              <span style={{ textAlign: "right" }}>{en ? "Cost" : "Costo"}</span>
              <span style={{ textAlign: "right" }}>{en ? "Margin" : "Margen"}</span>
              <span style={{ textAlign: "right" }}>{en ? "Mix" : "Mezcla"}</span>
              <span style={{ textAlign: "right" }}>{en ? "Group" : "Grupo"}</span>
            </div>
          )}
          {rows.map((r, i) => isMobile ? (
            <div key={r.recipe.id} style={{ position: "relative", padding: "12px 16px", display: "flex", flexDirection: "column", gap: 6 }}>{i > 0 && sep(16)}
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ flex: 1, fontSize: 15, fontWeight: 600, color: TEXT, minWidth: 0 }}>{r.recipe.name}</span>{badge(r.cls)}
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "4px 14px", fontSize: 13, color: TEXT2 }}>
                <span>{en ? "Sold" : "Vendidos"} <b style={{ color: TEXT }}>{r.qty}</b></span>
                <span>{en ? "Price" : "Precio"} <b style={{ color: TEXT }}>{money(r.price)}</b></span>
                <span>{en ? "Cost" : "Costo"} <b style={{ color: TEXT }}>{money(r.cost)}</b></span>
                <span>{en ? "Margin" : "Margen"} <b style={{ color: TEXT }}>{money(r.cm)}</b></span>
                <span>{en ? "Mix" : "Mezcla"} <b style={{ color: TEXT }}>{pct(r.mix)}</b></span>
              </div>
            </div>
          ) : (
            <div key={r.recipe.id} style={{ position: "relative", display: "grid", gridTemplateColumns: "minmax(0,2fr) 0.7fr 0.9fr 0.8fr 0.8fr 0.7fr minmax(160px,1.3fr)", gap: 8, alignItems: "center", padding: "10px 16px", fontSize: 14, color: TEXT }}>{i > 0 && sep(16)}
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.names.join(", ")}>{r.recipe.name}</span>
              <span style={{ textAlign: "right" }}>{r.qty}</span>
              <span style={{ textAlign: "right" }}>{money(r.price)}</span>
              <span style={{ textAlign: "right", color: TEXT2 }}>{money(r.cost)}</span>
              <span style={{ textAlign: "right", fontWeight: 600 }}>{money(r.cm)}</span>
              <span style={{ textAlign: "right", color: TEXT2 }}>{pct(r.mix)}</span>
              <span style={{ textAlign: "right" }}>{badge(r.cls)}</span>
            </div>
          ))}
        </div>
        <p style={{ fontSize: 12, color: TEXT2, lineHeight: 1.5, margin: "8px 16px 0" }}>
          {en
            ? `Price is the average you actually charged (net sales ÷ units sold). Margin = price − recipe cost per portion. Popular = at least ${pct(popLine)} of dishes sold (70% of an even share). High margin = at least ${money(avgCm)}, the menu's average margin.`
            : `El precio es el promedio que cobraste de verdad (ventas netas ÷ unidades). Margen = precio − costo de la receta por porción. Popular = al menos ${pct(popLine)} de los platos vendidos (70% de una parte igual). Margen alto = al menos ${money(avgCm)}, el margen promedio del menú.`}
        </p>
        {noCost.length > 0 && (
          <div style={{ fontSize: 12, color: FC_WARN, margin: "8px 16px 0", display: "flex", gap: 6, alignItems: "flex-start", lineHeight: 1.5 }}>
            <i className="ti ti-alert-triangle" aria-hidden="true" style={{ marginTop: 2 }}/>
            <span>{en ? `Left out because the recipe has no cost yet: ${noCost.map(r => r.recipe.name).join(", ")}.` : `No cuentan porque la receta todavía no tiene costo: ${noCost.map(r => r.recipe.name).join(", ")}.`}</span>
          </div>
        )}
      </>)}
    </div>
    </div>
  );
}

function Sales() {
  const { lang, currency, currentUser, invoices } = useApp();
  const isMobile = useIsMobile();
  const showToast = useToast();
  const en = lang === "en";
  const rid = currentUser?.restaurant_id;
  const canEdit = currentUser?.role === "admin" || currentUser?.permissions?.sales === "edit";
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [missingTable, setMissingTable] = useState(false);
  const [counts, setCounts] = useState([]);           // inventory counts: [{id, date, value}]
  const [imp, setImp] = useState(null);               // file being imported
  const [manual, setManual] = useState(null);         // hand-typed total: {start, end, net}
  const [saving, setSaving] = useState(false);
  const [selId, setSelId] = useState(null);
  const [startCount, setStartCount] = useState("auto");
  const [endCount, setEndCount] = useState("auto");
  const fileRef = useRef(null);

  const isMissingTable = (err) => err && (err.code === "42P01" || err.code === "PGRST205" || /sales_reports/.test(err.message || ""));

  useEffect(() => {
    async function load() {
      const [rep, cnt] = await Promise.all([
        supabase.from("sales_reports").select("*").eq("restaurant_id", rid).order("period_start", { ascending: false }),
        supabase.from("inventory_counts").select("id,count_date,total_value").eq("restaurant_id", rid).order("count_date", { ascending: true }),
      ]);
      if (rep.error) { if (isMissingTable(rep.error)) setMissingTable(true); }
      else setReports(rep.data || []);
      if (!cnt.error) setCounts((cnt.data || []).map(c => {
        const d = new Date(c.count_date);
        const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        return { id: c.id, date: local, value: parseFloat(c.total_value) || 0 };
      }));
      setLoading(false);
    }
    load();
  }, [rid]);

  const fmtDay = (iso) => iso ? new Date(iso + "T00:00:00").toLocaleDateString(en ? "en-US" : "es-US", { day: "numeric", month: "short", year: "numeric" }) : "—";
  const fmtPeriod = (a, b) => `${fmtDay(a)} – ${fmtDay(b)}`;
  const money = (n) => (n < 0 ? "-" : "") + currency + Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  async function onFile(e) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const rows = await readSalesFile(file);
      if (!rows.length) { alert(en ? "The file is empty." : "El archivo está vacío."); return; }
      const a = analyzeSalesRows(rows, file.name);
      if (a.mode === "table") {
        const s = summarizeSalesTable(a.data, a.map);
        let [start, end] = salesPeriodFromDates(s.dates);
        if (!start) [start, end] = salesPeriodFromName(file.name);
        setImp({ ...a, fileName: file.name, start, end });
      } else setImp({ ...a, fileName: file.name });
      setManual(null);
    } catch (err) {
      alert(en ? "Could not read that file. Upload a CSV or Excel file." : "No se pudo leer ese archivo. Sube un archivo CSV o Excel.");
    }
  }

  // What the import would save, recomputed as the user changes columns or dates.
  const preview = (() => {
    if (!imp) return null;
    if (imp.mode === "summary") return { net: imp.net, gross: imp.gross, disc: imp.disc, items: [], rowsUsed: 0 };
    const s = summarizeSalesTable(imp.data, imp.map);
    return { net: s.net, gross: null, disc: null, items: s.items, rowsUsed: s.rowsUsed };
  })();

  function setMap(k, v) {
    setImp(x => {
      const map = { ...x.map, [k]: parseInt(v, 10) };
      const next = { ...x, map };
      if (k === "date") {
        const [start, end] = salesPeriodFromDates(summarizeSalesTable(x.data, map).dates);
        if (start) { next.start = start; next.end = end; }
      }
      return next;
    });
  }

  const missingTableMsg = () => alert(en
    ? "Sales cannot be saved yet: the sales table does not exist in the database. Run the file 04-add-sales-reports.sql once in Supabase, then save again."
    : "Todavía no se pueden guardar las ventas: falta la tabla de ventas en la base de datos. Corre una vez el archivo 04-add-sales-reports.sql en Supabase y vuelve a guardar.");

  async function saveReport(row) {
    if (!row.period_start || !row.period_end) { alert(en ? "Choose the start and end dates of the period." : "Elige la fecha de inicio y de fin del período."); return; }
    if (row.period_end < row.period_start) { alert(en ? "The end date is before the start date." : "La fecha final es anterior a la inicial."); return; }
    const same = reports.find(r => r.period_start === row.period_start && r.period_end === row.period_end);
    if (same && !window.confirm(en
      ? `There is already a report for ${fmtPeriod(row.period_start, row.period_end)}. Replace it with this one?`
      : `Ya hay un reporte para ${fmtPeriod(row.period_start, row.period_end)}. ¿Reemplazarlo con este?`)) return;
    if (missingTable) { missingTableMsg(); return; }
    setSaving(true);
    const { data, error } = await supabase.from("sales_reports").insert({ ...row, restaurant_id: rid, created_by: currentUser?.name || "" }).select().single();
    if (error) {
      setSaving(false);
      if (isMissingTable(error)) { setMissingTable(true); missingTableMsg(); return; }
      alert((en ? "Could not save: " : "No se pudo guardar: ") + error.message);
      return;
    }
    if (same) await supabase.from("sales_reports").delete().eq("id", same.id).eq("restaurant_id", rid);
    setReports(p => [data, ...p.filter(r => r.id !== same?.id)].sort((a, b) => b.period_start.localeCompare(a.period_start)));
    setSelId(data.id); setStartCount("auto"); setEndCount("auto");
    setImp(null); setManual(null); setSaving(false);
    showToast(en ? "Sales saved" : "Ventas guardadas");
  }

  function saveImport() {
    if (!(preview.net > 0)) { alert(en ? "No sales found with those columns. Check the sales column." : "No se encontraron ventas con esas columnas. Revisa la columna de ventas."); return; }
    saveReport({
      period_start: imp.start, period_end: imp.end,
      net_sales: preview.net, gross_sales: preview.gross, discounts: preview.disc,
      items: preview.items, source: imp.mode === "summary" ? "file-summary" : "file-items", file_name: imp.fileName,
    });
  }

  function saveManual() {
    const net = parseMoney(manual.net);
    if (!(net > 0)) { alert(en ? "Enter the net sales amount." : "Escribe el monto de ventas netas."); return; }
    saveReport({ period_start: manual.start, period_end: manual.end, net_sales: net, items: [], source: "manual" });
  }

  async function deleteReport(r) {
    if (!window.confirm(en ? `Delete the sales for ${fmtPeriod(r.period_start, r.period_end)}?` : `¿Eliminar las ventas de ${fmtPeriod(r.period_start, r.period_end)}?`)) return;
    const { error } = await supabase.from("sales_reports").delete().eq("id", r.id).eq("restaurant_id", rid);
    if (error) { alert(error.message); return; }
    setReports(p => p.filter(x => x.id !== r.id));
    if (selId === r.id) setSelId(null);
  }

  // ── Real food cost for the selected period ──
  const sel = reports.find(r => r.id === selId) || reports[0] || null;
  const addDays = (iso, n) => { const d = new Date(iso + "T00:00:00"); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  let fc = null;
  if (sel) {
    // Opening count: the last one on or before the first day (or the day after).
    // Closing count: the last one after the opening, up to 3 days after the period ends.
    const autoStart = [...counts].reverse().find(c => c.date <= addDays(sel.period_start, 1)) || null;
    const autoEnd = [...counts].reverse().find(c => c.date <= addDays(sel.period_end, 3) && c.date > (autoStart ? autoStart.date : addDays(sel.period_start, -1))) || null;
    const pick = (v, auto) => v === "auto" ? auto : v === "none" ? null : counts.find(c => String(c.id) === v) || null;
    const cs = pick(startCount, autoStart), ce = pick(endCount, autoEnd);
    const invs = (invoices || []).filter(i => i.date && i.date >= sel.period_start && i.date <= sel.period_end);
    const purchases = invs.reduce((s, i) => s + (isNaN(parseMoney(i.total)) ? 0 : parseMoney(i.total)), 0);
    const net = parseFloat(sel.net_sales) || 0;
    const complete = !!(cs && ce);
    const used = complete ? cs.value + purchases - ce.value : purchases;
    const pct = net > 0 ? (used / net) * 100 : null;
    fc = { cs, ce, invs, purchases, net, complete, used, pct };
  }
  const fcColor = (p) => p == null ? TEXT2 : p <= 30 ? FC_OK : p <= 40 ? FC_WARN : FC_ERR;

  const secHead = { fontSize: 13, color: TEXT2, textTransform: "uppercase", letterSpacing: 0.3, margin: "0 0 6px 16px" };
  const group = { background: SURF, borderRadius: 12, overflow: "hidden", border: `1px solid ${BDR}` };
  const sep = (left) => <span aria-hidden="true" style={{ position: "absolute", left, right: 0, top: 0, height: 1, background: BDR }}/>;
  const row = { position: "relative", display: "flex", alignItems: "center", gap: 12, minHeight: 48, padding: "10px 16px" };
  const countLabel = (c) => `${fmtDay(c.date)} · ${money(c.value)}`;
  const colSelect = (k, label, optional) => (
    <label style={{ display: "flex", flexDirection: "column", gap: 5, flex: "1 1 160px", minWidth: 0 }}>
      <span style={g.lbl}>{label}</span>
      <select style={{ ...g.sel, width: "100%" }} value={imp.map[k]} onChange={e => setMap(k, e.target.value)}>
        <option value={-1}>{optional ? (en ? "— None —" : "— Ninguna —") : (en ? "— Choose —" : "— Elegir —")}</option>
        {imp.headers.map((h, i) => <option key={i} value={i}>{h || `${en ? "Column" : "Columna"} ${i + 1}`}</option>)}
      </select>
    </label>
  );
  const dateInputs = (obj, set) => (
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      <label style={{ display: "flex", flexDirection: "column", gap: 5, flex: "1 1 150px" }}>
        <span style={g.lbl}>{en ? "From" : "Desde"}</span>
        <input type="date" style={g.inp} value={obj.start || ""} onChange={e => set({ ...obj, start: e.target.value })}/>
      </label>
      <label style={{ display: "flex", flexDirection: "column", gap: 5, flex: "1 1 150px" }}>
        <span style={g.lbl}>{en ? "To" : "Hasta"}</span>
        <input type="date" style={g.inp} value={obj.end || ""} onChange={e => set({ ...obj, end: e.target.value })}/>
      </label>
    </div>
  );

  if (loading) return <div style={{ padding: 20, color: TEXT2, fontSize: 13 }}>{en ? "Loading…" : "Cargando…"}</div>;

  return (
    <div style={{ padding: isMobile ? 12 : 20, display: "flex", flexDirection: "column", gap: 22, maxWidth: 820 }}>
      {missingTable && (
        <div style={{ ...group, padding: "14px 16px", display: "flex", gap: 12, alignItems: "flex-start" }}>
          <i className="ti ti-database-exclamation" aria-hidden="true" style={{ fontSize: 20, color: FC_WARN, marginTop: 1 }}/>
          <div style={{ fontSize: 13, color: TEXT, lineHeight: 1.5 }}>
            <b>{en ? "One setup step is missing." : "Falta un paso de configuración."}</b>{" "}
            {en ? "The sales table does not exist yet in the database. Your administrator needs to run the file 04-add-sales-reports.sql once in Supabase. Nothing else changes."
                : "La tabla de ventas todavía no existe en la base de datos. Hay que correr una vez el archivo 04-add-sales-reports.sql en Supabase. No cambia nada más."}
          </div>
        </div>
      )}

      {/* ── Upload ── */}
      {canEdit && !imp && !manual && (
        <div>
          <h2 style={secHead}>{en ? "Add sales" : "Agregar ventas"}</h2>
          <div style={{ ...group, padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ fontSize: 13, color: TEXT2, lineHeight: 1.5 }}>
              {en ? "Upload the sales report from your POS (Square or any other) as CSV or Excel. A report by item also tells ChefCost how many of each dish you sold. Only totals are saved: no customer, card or phone data."
                  : "Sube el reporte de ventas de tu sistema (Square u otro) en CSV o Excel. Si es el reporte por artículo, ChefCost también sabe cuántos vendiste de cada plato. Solo se guardan los totales: nada de clientes, tarjetas ni teléfonos."}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button style={g.btnP} onClick={() => fileRef.current?.click()}>
                <i className="ti ti-upload" aria-hidden="true"/>{en ? "Upload report" : "Subir reporte"}
              </button>
              <button style={g.btnS} onClick={() => { const t = new Date(); const [a, b] = monthBounds(`${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-01`); setManual({ start: a, end: b, net: "" }); }}>
                <i className="ti ti-pencil" aria-hidden="true"/>{en ? "Type the total" : "Escribir el total"}
              </button>
              <input ref={fileRef} type="file" accept=".csv,.txt,.xlsx,.xls,text/csv" style={{ display: "none" }} onChange={onFile}/>
            </div>
          </div>
        </div>
      )}

      {/* ── Import preview ── */}
      {imp && (
        <div>
          <h2 style={secHead}>{en ? "Check before saving" : "Revisa antes de guardar"}</h2>
          <div style={{ ...group, padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: TEXT2, minWidth: 0 }}>
              <i className="ti ti-file-spreadsheet" aria-hidden="true" style={{ fontSize: 18 }}/>
              <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{imp.fileName}</span>
            </div>
            {imp.mode === "table" ? (
              <>
                <div style={{ fontSize: 13, color: TEXT2 }}>{en ? "Which column is which? ChefCost guessed; change any that are wrong." : "¿Qué columna es cuál? ChefCost las adivinó; cambia la que esté mal."}</div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {colSelect("item", en ? "Dish / item" : "Plato / artículo", true)}
                  {colSelect("qty", en ? "Quantity sold" : "Cantidad vendida", true)}
                  {colSelect("net", en ? "Net sales (or total)" : "Ventas netas (o total)", false)}
                  {colSelect("date", en ? "Date" : "Fecha", true)}
                </div>
              </>
            ) : (
              <div style={{ fontSize: 13, color: TEXT2 }}>{en ? "Sales summary: the \"Net sales\" row is used." : "Resumen de ventas: se usa la fila \"Net sales\" (ventas netas)."}</div>
            )}
            {dateInputs(imp, setImp)}
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 160px", background: SURF2, borderRadius: 10, padding: "10px 14px" }}>
                <div style={{ fontSize: 12, color: TEXT2 }}>{en ? "Net sales" : "Ventas netas"}</div>
                <div style={{ fontSize: 22, fontWeight: 700, color: TEXT }}>{money(preview.net)}</div>
              </div>
              {imp.mode === "table" && (
                <div style={{ flex: "1 1 160px", background: SURF2, borderRadius: 10, padding: "10px 14px" }}>
                  <div style={{ fontSize: 12, color: TEXT2 }}>{en ? "Dishes" : "Platos"}</div>
                  <div style={{ fontSize: 22, fontWeight: 700, color: TEXT }}>{preview.items.length}</div>
                  <div style={{ fontSize: 11, color: TEXT2 }}>{preview.rowsUsed} {en ? "lines read" : "líneas leídas"}</div>
                </div>
              )}
            </div>
            {preview.items.length > 0 && (
              <div style={{ border: `1px solid ${BDR}`, borderRadius: 10, overflow: "hidden" }}>
                <div style={{ display: "flex", gap: 8, padding: "8px 12px", fontSize: 12, color: TEXT2, background: SURF2 }}>
                  <span style={{ flex: 1 }}>{en ? "Dish" : "Plato"}</span><span style={{ width: 60, textAlign: "right" }}>{en ? "Sold" : "Vendidos"}</span><span style={{ width: 90, textAlign: "right" }}>{en ? "Net sales" : "Ventas"}</span>
                </div>
                {preview.items.slice(0, 8).map((it, i) => (
                  <div key={i} style={{ display: "flex", gap: 8, padding: "8px 12px", fontSize: 13, borderTop: `1px solid ${BDR}` }}>
                    <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: TEXT }}>{it.name}</span>
                    <span style={{ width: 60, textAlign: "right", color: TEXT2 }}>{it.qty}</span>
                    <span style={{ width: 90, textAlign: "right", color: TEXT }}>{money(it.net)}</span>
                  </div>
                ))}
                {preview.items.length > 8 && <div style={{ padding: "8px 12px", fontSize: 12, color: TEXT2, borderTop: `1px solid ${BDR}` }}>+{preview.items.length - 8} {en ? "more" : "más"}</div>}
              </div>
            )}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button style={g.btnS} onClick={() => setImp(null)}>{en ? "Cancel" : "Cancelar"}</button>
              <button style={g.btnP} onClick={saveImport} disabled={saving}>{saving ? (en ? "Saving…" : "Guardando…") : (en ? "Save sales" : "Guardar ventas")}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Hand-typed total ── */}
      {manual && (
        <div>
          <h2 style={secHead}>{en ? "Type the total" : "Escribir el total"}</h2>
          <div style={{ ...group, padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
            {dateInputs(manual, setManual)}
            <label style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              <span style={g.lbl}>{en ? "Net sales for the period (after discounts, without tax or tips)" : "Ventas netas del período (después de descuentos, sin impuestos ni propinas)"}</span>
              <input style={g.inp} inputMode="decimal" placeholder="0.00" value={manual.net} onChange={e => setManual({ ...manual, net: e.target.value })}/>
            </label>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end", flexWrap: "wrap" }}>
              <button style={g.btnS} onClick={() => setManual(null)}>{en ? "Cancel" : "Cancelar"}</button>
              <button style={g.btnP} onClick={saveManual} disabled={saving}>{saving ? (en ? "Saving…" : "Guardando…") : (en ? "Save sales" : "Guardar ventas")}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Real food cost ── */}
      {sel && fc && (
        <div>
          <h2 style={secHead}>{en ? "Real food cost" : "Food cost real"}</h2>
          <div style={group}>
            <div style={{ padding: "16px", display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <div style={{ fontSize: 15, fontWeight: 600, color: TEXT }}>{fmtPeriod(sel.period_start, sel.period_end)}</div>
                <div style={{ fontSize: 12, color: TEXT2, marginTop: 2 }}>
                  {fc.complete
                    ? (en ? "Opening inventory + purchases − closing inventory, divided by net sales." : "Inventario inicial + compras − inventario final, dividido entre ventas netas.")
                    : (en ? "Estimate: purchases ÷ net sales. Add an opening and a closing inventory count for the real number." : "Estimado: compras ÷ ventas netas. Para el número real hace falta un conteo de inventario al inicio y otro al final.")}
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <div style={{ fontSize: 34, fontWeight: 700, color: fcColor(fc.pct), lineHeight: 1 }}>{fc.pct == null ? "—" : `${fc.pct.toFixed(1)}%`}</div>
                <div style={{ fontSize: 12, color: TEXT2, marginTop: 4 }}>{fc.complete ? (en ? "Food cost" : "Food cost") : (en ? "Estimated" : "Estimado")} · {en ? "target ≤30%" : "meta ≤30%"}</div>
              </div>
            </div>
            <div style={{ ...row, flexWrap: isMobile ? "wrap" : "nowrap", gap: isMobile ? 8 : 12 }}>{sep(16)}
              <span style={{ flex: 1, fontSize: 14, color: TEXT, minWidth: 140 }}>{en ? "Opening inventory" : "Inventario inicial"}</span>
              <select aria-label={en ? "Opening inventory count" : "Conteo de inventario inicial"} style={{ ...g.sel, width: isMobile ? "100%" : "auto", maxWidth: isMobile ? "100%" : 260 }} value={startCount} onChange={e => setStartCount(e.target.value)}>
                <option value="auto">{fc.cs && startCount === "auto" ? countLabel(fc.cs) : (en ? "Automatic" : "Automático")}</option>
                {counts.map(c => <option key={c.id} value={String(c.id)}>{countLabel(c)}</option>)}
                <option value="none">{en ? "No count" : "Sin conteo"}</option>
              </select>
            </div>
            <div style={row}>{sep(16)}
              <span style={{ flex: 1, fontSize: 14, color: TEXT }}>{en ? "Purchases" : "Compras"} <span style={{ fontSize: 12, color: TEXT2 }}>({fc.invs.length} {en ? (fc.invs.length === 1 ? "invoice" : "invoices") : (fc.invs.length === 1 ? "factura" : "facturas")})</span></span>
              <span style={{ fontSize: 14, color: TEXT }}>+ {money(fc.purchases)}</span>
            </div>
            <div style={{ ...row, flexWrap: isMobile ? "wrap" : "nowrap", gap: isMobile ? 8 : 12 }}>{sep(16)}
              <span style={{ flex: 1, fontSize: 14, color: TEXT, minWidth: 140 }}>{en ? "Closing inventory" : "Inventario final"}</span>
              <select aria-label={en ? "Closing inventory count" : "Conteo de inventario final"} style={{ ...g.sel, width: isMobile ? "100%" : "auto", maxWidth: isMobile ? "100%" : 260 }} value={endCount} onChange={e => setEndCount(e.target.value)}>
                <option value="auto">{fc.ce && endCount === "auto" ? countLabel(fc.ce) : (en ? "Automatic" : "Automático")}</option>
                {counts.map(c => <option key={c.id} value={String(c.id)}>{countLabel(c)}</option>)}
                <option value="none">{en ? "No count" : "Sin conteo"}</option>
              </select>
            </div>
            <div style={row}>{sep(16)}
              <span style={{ flex: 1, fontSize: 14, color: TEXT, fontWeight: 600 }}>{en ? "Food cost used" : "Costo de comida usado"}</span>
              <span style={{ fontSize: 14, color: TEXT, fontWeight: 600 }}>{money(fc.used)}</span>
            </div>
            <div style={row}>{sep(16)}
              <span style={{ flex: 1, fontSize: 14, color: TEXT }}>{en ? "Net sales" : "Ventas netas"}</span>
              <span style={{ fontSize: 14, color: TEXT }}>{money(fc.net)}</span>
            </div>
          </div>
          {fc.invs.length === 0 && (
            <div style={{ fontSize: 12, color: FC_WARN, margin: "8px 16px 0", display: "flex", gap: 6, alignItems: "center" }}>
              <i className="ti ti-alert-triangle" aria-hidden="true"/>
              {en ? "There are no invoices in this period, so purchases count as $0." : "No hay facturas en este período, así que las compras cuentan como $0."}
            </div>
          )}
        </div>
      )}

      {/* ── Menu engineering ── */}
      {sel && Array.isArray(sel.items) && sel.items.length > 0 && <MenuEngineering key={sel.id} report={sel} money={money} isMobile={isMobile} fc={fc}/>}

      {/* ── Saved periods ── */}
      {!missingTable && (
        <div>
          <h2 style={secHead}>{en ? "Saved sales" : "Ventas guardadas"}</h2>
          <div style={group}>
            {reports.length === 0 && (
              <div style={{ padding: "16px", fontSize: 13, color: TEXT2 }}>{en ? "No sales yet. Upload your first report." : "Todavía no hay ventas. Sube tu primer reporte."}</div>
            )}
            {reports.map((r, i) => {
              const active = sel && sel.id === r.id;
              const nItems = Array.isArray(r.items) ? r.items.length : 0;
              return (
                <div key={r.id} style={{ ...row, cursor: "pointer", background: active ? "rgba(120,120,128,0.08)" : SURF }}
                  role="button" tabIndex={0} aria-pressed={active}
                  onClick={() => { setSelId(r.id); setStartCount("auto"); setEndCount("auto"); }}
                  onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { setSelId(r.id); setStartCount("auto"); setEndCount("auto"); } }}>
                  {i > 0 && sep(16)}
                  <i className={`ti ${active ? "ti-circle-check-filled" : "ti-calendar"}`} aria-hidden="true" style={{ fontSize: 18, color: active ? ACCENT : TEXT2 }}/>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, color: TEXT, fontWeight: 500 }}>{fmtPeriod(r.period_start, r.period_end)}</div>
                    <div style={{ fontSize: 12, color: TEXT2, marginTop: 2 }}>
                      {r.source === "manual" ? (en ? "Typed by hand" : "Escrito a mano") : (nItems ? `${nItems} ${en ? (nItems === 1 ? "dish" : "dishes") : (nItems === 1 ? "plato" : "platos")}` : (en ? "Totals only" : "Solo totales"))}
                    </div>
                  </div>
                  <span style={{ fontSize: 14, color: TEXT, fontWeight: 600 }}>{money(parseFloat(r.net_sales) || 0)}</span>
                  {canEdit && (
                    <button aria-label={en ? "Delete" : "Eliminar"} title={en ? "Delete" : "Eliminar"} onClick={e => { e.stopPropagation(); deleteReport(r); }}
                      style={{ ...g.btnI, width: 36, height: 36, padding: 0, justifyContent: "center", color: FC_ERR }}>
                      <i className="ti ti-trash" aria-hidden="true" style={{ fontSize: 16 }}/>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// Admins edit their restaurant's name and logo. Goes through update_my_restaurant() (SQL 10),
// which can change only those two fields, never the plan.
// Draws the logo centered on a 200x200 canvas at `scale` of the circle, so nothing is cut by the round frame.
function renderLogo(src, scale) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const S = 200, c = document.createElement("canvas");
      c.width = S; c.height = S;
      const k = (S * scale) / Math.max(img.width, img.height), w = img.width * k, h = img.height * k;
      c.getContext("2d").drawImage(img, (S - w) / 2, (S - h) / 2, w, h);
      resolve(c.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error("bad image"));
    img.src = src;
  });
}
const readAsDataURL = (file) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });

function RestaurantProfile() {
  const { lang, restaurantName, setRestaurantName, restaurantLogo, setRestaurantLogo } = useApp();
  const showToast = useToast();
  const en = lang === "en";
  const [name, setName] = useState(restaurantName || "");
  const [logo, setLogo] = useState(restaurantLogo || null);
  const [saving, setSaving] = useState(false);
  const [orig, setOrig] = useState(null);     // the uploaded picture, kept to redraw at another size
  const [scale, setScale] = useState(0.8);
  const fileRef = useRef(null);
  const changed = name.trim() !== (restaurantName || "") || logo !== (restaurantLogo || null);
  const group = { background: SURF, borderRadius: 12, overflow: "hidden", border: `1px solid ${BDR}` };
  const secHead = { fontSize: 13, color: TEXT2, textTransform: "uppercase", letterSpacing: 0.3, margin: "0 0 6px 16px", fontWeight: 400 };

  async function pick(e) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!/^image\//.test(f.type)) { alert(en ? "Choose an image file (PNG or JPG)." : "Elige un archivo de imagen (PNG o JPG)."); return; }
    try { const src = await readAsDataURL(f); setOrig(src); setScale(0.8); setLogo(await renderLogo(src, 0.8)); }
    catch (err) { alert(en ? "Could not read that image." : "No se pudo leer esa imagen."); }
  }
  async function resize(v) {
    setScale(v);
    if (orig) { try { setLogo(await renderLogo(orig, v)); } catch (e) {} }
  }

  async function save() {
    if (!name.trim()) { alert(en ? "Enter the restaurant name." : "Escribe el nombre del restaurante."); return; }
    setSaving(true);
    const { error } = await supabase.rpc("update_my_restaurant", { p_name: name.trim(), p_logo: logo });
    setSaving(false);
    if (error) {
      alert(/update_my_restaurant|PGRST202|schema cache/i.test((error.message || "") + (error.code || ""))
        ? (en ? "One setup step is missing: run 10-nombre-y-logo-restaurante.sql once in Supabase." : "Falta un paso de configuración: corre una vez 10-nombre-y-logo-restaurante.sql en Supabase.")
        : (en ? "Could not save: " : "No se pudo guardar: ") + error.message);
      return;
    }
    setRestaurantName(name.trim()); setRestaurantLogo(logo); setOrig(null);
    showToast(en ? "Restaurant saved" : "Restaurante guardado");
  }

  return (
    <div>
      <h2 style={secHead}>{en ? "Restaurant" : "Restaurante"}</h2>
      <div style={group}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 16px", flexWrap: "wrap" }}>
          <div style={{ width: 64, height: 64, borderRadius: "50%", overflow: "hidden", border: `1px solid ${BDR}`, background: SURF, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
            <img src={logo || "/knives-logo.png"} alt={en ? "Restaurant logo" : "Logo del restaurante"} style={{ width: logo ? "100%" : "70%", height: logo ? "100%" : "70%", objectFit: "contain" }}/>
          </div>
          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ fontSize: 15, color: TEXT }}>{en ? "Logo" : "Logo"}</div>
            <div style={{ fontSize: 12, color: TEXT2, lineHeight: 1.4 }}>{en ? "Shown next to the menu. A square PNG or JPG works best." : "Se ve junto al menú. Funciona mejor una imagen cuadrada PNG o JPG."}</div>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button style={{ ...g.btnS, minHeight: 36, padding: "6px 14px" }} onClick={() => fileRef.current?.click()}>
              <i className="ti ti-upload" aria-hidden="true"/>{logo ? (en ? "Change" : "Cambiar") : (en ? "Upload" : "Subir")}
            </button>
            {logo && <button aria-label={en ? "Remove logo" : "Quitar logo"} title={en ? "Remove logo" : "Quitar logo"} style={{ ...g.btnI, width: 36, height: 36, padding: 0, justifyContent: "center", color: FC_ERR }} onClick={() => { setLogo(null); setOrig(null); }}>
              <i className="ti ti-trash" aria-hidden="true" style={{ fontSize: 16 }}/>
            </button>}
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" style={{ display: "none" }} onChange={pick}/>
          </div>
        </div>
        {orig && logo && (
          <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 12, padding: "10px 16px", flexWrap: "wrap" }}>
            <span aria-hidden="true" style={{ position: "absolute", left: 16, right: 0, top: 0, height: 1, background: BDR }}/>
            <label htmlFor="logoSize" style={{ fontSize: 15, color: TEXT, minWidth: 70 }}>{en ? "Size" : "Tamaño"}</label>
            <i className="ti ti-zoom-out" aria-hidden="true" style={{ fontSize: 16, color: TEXT2 }}/>
            <input id="logoSize" type="range" min="0.4" max="1" step="0.02" value={scale} onChange={e => resize(parseFloat(e.target.value))} style={{ flex: 1, minWidth: 120, accentColor: ACCENT }}/>
            <i className="ti ti-zoom-in" aria-hidden="true" style={{ fontSize: 16, color: TEXT2 }}/>
          </div>
        )}
        <div style={{ position: "relative", display: "flex", alignItems: "center", gap: 12, padding: "10px 16px", flexWrap: "wrap" }}>
          <span aria-hidden="true" style={{ position: "absolute", left: 16, right: 0, top: 0, height: 1, background: BDR }}/>
          <label htmlFor="restName" style={{ fontSize: 15, color: TEXT, minWidth: 70 }}>{en ? "Name" : "Nombre"}</label>
          <input id="restName" style={{ ...g.inp, flex: 1, minWidth: 160 }} value={name} maxLength={80} onChange={e => setName(e.target.value)} placeholder={en ? "Restaurant name" : "Nombre del restaurante"}/>
        </div>
      </div>
      {changed && (
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 10 }}>
          <button style={g.btnS} onClick={() => { setName(restaurantName || ""); setLogo(restaurantLogo || null); setOrig(null); }}>{en ? "Cancel" : "Cancelar"}</button>
          <button style={g.btnP} onClick={save} disabled={saving}>{saving ? (en ? "Saving…" : "Guardando…") : (en ? "Save" : "Guardar")}</button>
        </div>
      )}
    </div>
  );
}

function Settings() {
  const { currentUser, setUser, users, setUsers, lang, setLang, currency, setCurrency, unitSystem, setUnitSystem, mainSupplier, setMainSupplier, ingredients, restaurantName, setRestaurantName, restaurantLogo, setRestaurantLogo, plan, setPlan, inventoryDate, setInventoryDate, billing, refreshBilling, billingReturn, setBillingReturn, readOnly, settingsTab, setSettingsTab } = useApp();
  const [tab,setTab]=useState(billingReturn || settingsTab==="billing" ? "billing" : "account");
  useEffect(()=>{ if (settingsTab) setSettingsTab(null); },[]);
  const [editU,setEd]=useState(null);
  const [addNew,setAN]=useState(false);
  async function saveUser(u){
    const rid = currentUser?.restaurant_id;
    const isExisting = users.some(x=>x.id===u.id);
    if (isExisting) {
      const { id, password, auth_id, ...updateFields } = u;
      const { error } = await supabase.from("app_users").update({ ...updateFields, email: (u.email||"").trim().toLowerCase() }).eq("id", id);
      if (error) { alert((lang==="en"?"Could not save the user: ":"Error guardando usuario: ")+error.message); return; }
      if (password) {
        const pw = await supabase.rpc("admin_set_password", { p_user_id: id, p_password: password });
        if (pw.error) { alert((lang==="en"?"The password was not changed: ":"No se cambió la contraseña: ")+pw.error.message); return; }
      }
      const { password: _p, ...shown } = u;
      setUsers(p=>p.map(x=>x.id===u.id?shown:x));
    } else {
      // New members get a first password here; on their first sign-in it moves to Supabase Auth.
      const { id, auth_id, ...insertFields } = { ...u, email: (u.email||"").trim().toLowerCase(), restaurant_id: rid };
      const { data, error } = await supabase.from("app_users").insert(insertFields).select(USER_COLS).single();
      if (error) { alert((lang==="en"?"Could not create the user: ":"Error creando usuario: ")+error.message); return; }
      setUsers(p=>[...p,data]);
    }
    setEd(null); setAN(false);
  }
  async function removeUser(id){
    const { error } = await supabase.rpc("admin_delete_user", { p_user_id: id });
    if (error) { alert((lang==="en"?"Could not delete the user: ":"Error eliminando usuario: ")+error.message); return; }
    setUsers(p=>p.filter(x=>x.id!==id));
  }
  const tabs=[
    {id:"account",   label:t("myAccount",lang), icon:"ti-user"},
    {id:"language",  label:lang==="es"?"Idioma":"Language",      icon:"ti-language"},
    ...(currentUser.role==="admin"?[{id:"users",label:t("users",lang),icon:"ti-users"}]:[]),
    ...(currentUser.role==="admin"?[{id:"billing",label:lang==="en"?"Billing":"Suscripción",icon:"ti-credit-card"}]:[]),
  ];
  const [billYearly,setBillYearly]=useState(false);
  const [billBusy,setBillBusy]=useState(null);
  // Opens Stripe's payment page (or the customer portal) through the Supabase "billing" function.
  async function openBilling(body, key) {
    setBillBusy(key);
    try {
      const { data, error } = await supabase.functions.invoke("billing", { body: { ...body, lang } });
      if (error || !data?.url) throw error || new Error("no_url");
      window.location.href = data.url;
    } catch (e) {
      setBillBusy(null);
      alert(lang==="es"
        ? "No se pudo abrir la página de pago. Intenta de nuevo o escríbenos a soporte@chefcostapp.com."
        : "Could not open the payment page. Try again or email soporte@chefcostapp.com.");
    }
  }
  const atUserLimit = plan==="starter" && users.length >= BASIC_USER_LIMIT;
  // iOS grouped-list styles shared by the Settings tabs
  const SEC  = {fontSize:13,fontWeight:400,color:TEXT2,textTransform:"uppercase",letterSpacing:0.3,margin:"0 0 6px 16px"};
  const GRP  = {background:SURF,borderRadius:12,overflow:"hidden",border:`1px solid ${BDR}`};
  const ROW  = {position:"relative",display:"flex",alignItems:"center",gap:12,minHeight:48,padding:"0 16px"};
  const FOOT = {fontSize:13,color:TEXT2,margin:"8px 16px 0",lineHeight:1.45};
  const PAGE = {display:"flex",flexDirection:"column",gap:24,maxWidth:560,width:"100%"};
  const sep  = (left) => <span aria-hidden="true" style={{position:"absolute",left,right:0,top:0,height:1,background:BDR}}/>;
  const tile = (icon,bg) => <span aria-hidden="true" style={{width:30,height:30,borderRadius:7,background:bg,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><i className={`ti ${icon}`} style={{color:"#fff",fontSize:17}}/></span>;
  const iconBtn = {width:36,height:36,padding:0,justifyContent:"center",flexShrink:0};
  const suppliers=[...new Set(ingredients.map(i=>i.supplier).filter(Boolean))];
  async function updateMainSupplier(val){
    setMainSupplier(val);
    const rid = currentUser?.restaurant_id;
    const { error } = await supabase.from("app_settings").update({ main_supplier: val }).eq("restaurant_id", rid);
    if (error) console.error("Error guardando proveedor principal:", error.message);
  }
  const MODS=[{id:"dashboard",icon:"ti-layout-dashboard",label:"Dashboard"},{id:"ingredients",icon:"ti-basket",label:t("totalIngredients",lang)},{id:"recipes",icon:"ti-book",label:t("tabIngredients",lang)==="Ingredients"?"Recipes":"Recetas"},{id:"invoices",icon:"ti-receipt",label:lang==="en"?"Invoices":"Facturas"},{id:"inventory",icon:"ti-box",label:lang==="en"?"Inventory":"Inventario"},{id:"wastelog",icon:"ti-trash",label:"Waste Log"},{id:"sales",icon:"ti-chart-bar",label:lang==="en"?"Sales":"Ventas"}];
  return (
    <div style={{padding:24,display:"flex",flexDirection:"column",gap:16,maxWidth:680}}>
      <div role="tablist" style={{display:"flex",gap:4,background:"rgba(120,120,128,0.12)",borderRadius:10,padding:4,width:"fit-content",maxWidth:"100%",overflowX:"auto"}}>
        {tabs.map(tb=>(
          <button key={tb.id} role="tab" aria-selected={tab===tb.id} style={{whiteSpace:"nowrap",flexShrink:0,background:tab===tb.id?SURF:"transparent",color:tab===tb.id?TEXT:TEXT2,border:"none",borderRadius:8,padding:"8px 16px",fontSize:12,fontWeight:tab===tb.id?600:400,cursor:"pointer",display:"inline-flex",alignItems:"center",gap:6}} onClick={()=>setTab(tb.id)}>
            <i className={`ti ${tb.icon}`}/>{tb.label}
          </button>
        ))}
      </div>

      {tab==="account"&&(()=>{
        // iOS Settings style: profile card, grouped permission list, sign-out row
        const ROLE_LABEL={admin:{es:"Administrador",en:"Administrator"},chef:{es:"Chef",en:"Chef"},employee:{es:"Empleado",en:"Employee"}};
        const roleLbl=(ROLE_LABEL[currentUser.role]||{es:currentUser.role,en:currentUser.role})[lang==="es"?"es":"en"];
        const TILE={dashboard:"#5856D6",ingredients:"#248A3D",recipes:"#C93400",invoices:"#0062CC",inventory:"#7F6545",wastelog:"#D70015",shopping:"#0E7C8C"};
        const isAdmin=currentUser.role==="admin";
        const secHead={fontSize:13,color:TEXT2,textTransform:"uppercase",letterSpacing:0.3,margin:"0 0 6px 16px"};
        const group={background:SURF,borderRadius:12,overflow:"hidden",border:`1px solid ${BDR}`};
        return (
        <div style={{display:"flex",flexDirection:"column",gap:24,maxWidth:560,width:"100%"}}>
          <div style={{...group,padding:"20px 16px",display:"flex",alignItems:"center",gap:16}}>
            <div aria-hidden="true" style={{width:64,height:64,borderRadius:"50%",background:restaurantLogo?SURF:ACCENT,border:restaurantLogo?`1px solid ${BDR}`:"none",overflow:"hidden",color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,fontWeight:600,flexShrink:0,letterSpacing:0.5}}>{restaurantLogo?<img src={restaurantLogo} alt="" style={{width:"100%",height:"100%",objectFit:"contain"}}/>:currentUser.avatar}</div>
            <div style={{minWidth:0,flex:1}}>
              <div style={{fontSize:20,fontWeight:600,color:TEXT,lineHeight:1.2}}>{currentUser.name}</div>
              <div style={{fontSize:14,color:TEXT2,marginTop:2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{currentUser.email}</div>
              <div style={{display:"flex",flexWrap:"wrap",gap:6,marginTop:8}}>
                <span style={{fontSize:12,fontWeight:600,color:ACCENT,background:"rgba(200,49,43,0.10)",padding:"3px 10px",borderRadius:99}}>{roleLbl}</span>
                {restaurantName&&<span style={{fontSize:12,fontWeight:500,color:TEXT2,background:"rgba(120,120,128,0.12)",padding:"3px 10px",borderRadius:99,display:"inline-flex",alignItems:"center",gap:4}}><i className="ti ti-building-store" aria-hidden="true"/>{restaurantName}</span>}
              </div>
            </div>
          </div>

          {isAdmin&&<RestaurantProfile/>}

          <div>
            <h2 style={{...secHead,fontWeight:400}}>{lang==="en"?"Permissions":"Permisos"}</h2>
            <div style={group}>
              {MODS.map((mod,idx)=>{
                const perm=isAdmin?"edit":currentUser.permissions[mod.id];
                const nav=NAV.find(n=>n.id===mod.id);
                const label=nav?(lang==="es"?nav.es:nav.en):mod.label;
                const val=perm==="edit"?t("viewEdit",lang):perm==="view"?t("viewOnly",lang):t("noAccess",lang);
                return (
                  <div key={mod.id} style={{position:"relative",display:"flex",alignItems:"center",gap:12,minHeight:48,padding:"0 16px"}}>
                    {idx>0&&<span aria-hidden="true" style={{position:"absolute",left:58,right:0,top:0,height:1,background:BDR}}/>}
                    <span aria-hidden="true" style={{width:30,height:30,borderRadius:7,background:TILE[mod.id]||TEXT2,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                      <i className={`ti ${mod.icon}`} style={{color:"#fff",fontSize:17}}/>
                    </span>
                    <span style={{flex:1,fontSize:15,color:TEXT}}>{label}</span>
                    <span style={{fontSize:15,color:perm?TEXT2:"#8A8A8E",whiteSpace:"nowrap",display:"inline-flex",alignItems:"center",gap:6}}>
                      {perm==="edit"&&<i className="ti ti-pencil" aria-hidden="true" style={{fontSize:15}}/>}
                      {perm==="view"&&<i className="ti ti-eye" aria-hidden="true" style={{fontSize:15}}/>}
                      {!perm&&<i className="ti ti-lock" aria-hidden="true" style={{fontSize:15}}/>}
                      {val}
                    </span>
                  </div>
                );
              })}
            </div>
            <p style={{fontSize:13,color:TEXT2,margin:"8px 16px 0",lineHeight:1.4}}>
              {isAdmin ? t("adminFullAccess",lang)
                : (lang==="en"?"Your administrator manages these permissions.":"Tu administrador maneja estos permisos.")}
            </p>
          </div>

          <div style={group}>
            <button onClick={()=>setUser(null)} style={{width:"100%",minHeight:48,background:"none",border:"none",cursor:"pointer",fontSize:15,fontWeight:500,color:FC_ERR,display:"flex",alignItems:"center",justifyContent:"center",gap:8}}>
              <i className="ti ti-logout" aria-hidden="true"/>{t("signOut",lang)}
            </button>
          </div>
        </div>
        );
      })()}


      {tab==="language"&&(()=>{
        const es = lang==="es";
        const saveSettings = async (fields) => {
          const rid=currentUser?.restaurant_id;
          const { error } = await supabase.from("app_settings").update(fields).eq("restaurant_id",rid);
          if (error) console.error("Error guardando configuración:", error.message);
        };
        const pickLang = (l) => { setLang(l); try { localStorage.setItem("chefcost_lang", l); } catch(e) {} saveSettings({lang:l}); };
        const countryCode = COUNTRIES.find(c=>c.currency===currency&&c.unitSystem===unitSystem)?.code||"OTHER";
        const ctl = {border:"none",background:"transparent",fontFamily:"inherit",fontSize:15,color:TEXT2,textAlign:"right",textAlignLast:"right",outline:"none",cursor:"pointer",padding:"6px 0",maxWidth:"55%"};
        return (
        <div style={PAGE}>
          <div>
            <h2 style={SEC}>{es?"Idioma de la app":"App language"}</h2>
            <div style={GRP} role="radiogroup" aria-label={es?"Idioma de la app":"App language"}>
              {[["es","Español"],["en","English"]].map(([l,label],idx)=>(
                <button key={l} type="button" role="radio" aria-checked={lang===l} onClick={()=>pickLang(l)}
                  style={{...ROW,width:"100%",background:"none",border:"none",cursor:"pointer",textAlign:"left",fontFamily:"inherit"}}>
                  {idx>0&&sep(16)}
                  <span style={{flex:1,fontSize:15,color:TEXT}}>{label}</span>
                  {lang===l&&<i className="ti ti-check" aria-hidden="true" style={{color:ACCENT,fontSize:20}}/>}
                </button>
              ))}
            </div>
          </div>
          <div>
            <h2 style={SEC}>{es?"Moneda y unidades":"Currency & units"}</h2>
            <div style={GRP}>
              <label style={ROW}>
                <span style={{flex:1,fontSize:15,color:TEXT}}>{es?"País / Región":"Country / Region"}</span>
                <select style={ctl} value={countryCode} onChange={e=>{
                  const c=COUNTRIES.find(x=>x.code===e.target.value)||COUNTRIES[0];
                  setCurrency(c.currency); setUnitSystem(c.unitSystem);
                  saveSettings({currency:c.currency,unit_system:c.unitSystem});
                }}>
                  {COUNTRIES.map(c=><option key={c.code} value={c.code}>{countryName(c, lang)}</option>)}
                </select>
              </label>
              <label style={ROW}>
                {sep(16)}
                <span style={{flex:1,fontSize:15,color:TEXT}}>{es?"Símbolo de moneda":"Currency symbol"}</span>
                <input style={{...ctl,width:70,cursor:"text",color:TEXT}} value={currency} maxLength={4}
                  onChange={e=>{ setCurrency(e.target.value); saveSettings({currency:e.target.value}); }}/>
              </label>
              <label style={ROW}>
                {sep(16)}
                <span style={{flex:1,fontSize:15,color:TEXT}}>{es?"Sistema de medidas":"Unit system"}</span>
                <select style={ctl} value={unitSystem} onChange={e=>{ setUnitSystem(e.target.value); saveSettings({unit_system:e.target.value}); }}>
                  <option value="imperial">{es?"Imperial (lb, oz, fl oz)":"Imperial (lb, oz, fl oz)"}</option>
                  <option value="metric">{es?"Métrico (kg, g, L)":"Metric (kg, g, L)"}</option>
                </select>
              </label>
            </div>
            <p style={FOOT}>
              {es?"Tus precios se ven así: ":"Your prices look like: "}<strong style={{color:TEXT}}>{fmt(9.99,currency)}</strong>
              {es?" · Unidades por defecto: ":" · Default units: "}<strong style={{color:TEXT}}>{unitSystem==="imperial"?"lb / oz":"kg / g"}</strong>
            </p>
          </div>
        </div>
        );
      })()}

      {tab==="users"&&currentUser.role==="admin"&&(()=>{
        const es = lang==="es";
        const RL = {
          admin:    { label:es?"Administrador":"Administrator", icon:"ti-shield-check",    color:ACCENT,    desc:es?"Acceso total y maneja el equipo":"Full access, manages the team" },
          chef:     { label:"Chef",                             icon:"ti-tools-kitchen-2", color:"#C93400", desc:es?"Recetas e ingredientes":"Recipes and ingredients" },
          employee: { label:es?"Empleado":"Employee",           icon:"ti-user",            color:"#0062CC", desc:es?"Acceso limitado, por módulo":"Limited, set per module" },
        };
        const modName = (id) => { const n=NAV.find(x=>x.id===id); return n?(es?n.es:n.en):id; };
        return (
        <div style={PAGE}>
          <div style={{display:"flex",alignItems:"flex-end",justifyContent:"space-between",gap:12,flexWrap:"wrap"}}>
            <div>
              <div style={{fontSize:20,fontWeight:600,color:TEXT}}>{es?"Equipo":"Team"}</div>
              <div style={{fontSize:13,color:TEXT2,marginTop:2}}>{users.length} {es?(users.length===1?"miembro":"miembros"):(users.length===1?"member":"members")}</div>
            </div>
            {atUserLimit
              ? <button style={g.btnS} onClick={()=>setTab("billing")}><i className="ti ti-lock" aria-hidden="true"/>{es?"Límite de 3 · Mejorar plan":"3-member limit · Upgrade"}</button>
              : <button style={g.btnP} onClick={()=>setAN(true)}><i className="ti ti-user-plus" aria-hidden="true"/>{es?"Añadir miembro":"Add member"}</button>}
          </div>

          <div>
            <h2 style={SEC}>{es?"Miembros":"Members"}</h2>
            <div style={GRP}>
              {users.map((u,idx)=>{
                const isMe = u.id===currentUser.id;
                const r = RL[u.role] || { label:u.role, icon:"ti-user", color:TEXT2 };
                const perms = u.role==="admin" ? [] : Object.entries(u.permissions||{}).filter(([,v])=>v);
                const summary = u.role==="admin"
                  ? (es?"Acceso completo":"Full access")
                  : perms.length
                    ? perms.map(([m,v])=>`${modName(m)} (${v==="edit"?(es?"editar":"edit"):(es?"ver":"view")})`).join(" · ")
                    : (es?"Sin acceso a módulos":"No module access");
                return (
                  <div key={u.id} style={{...ROW,alignItems:"flex-start",padding:"12px 16px"}}>
                    {idx>0&&sep(68)}
                    <div aria-hidden="true" style={{width:40,height:40,borderRadius:"50%",background:"#E5E5EA",color:TEXT,display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,fontWeight:600,flexShrink:0}}>{u.avatar||u.name.slice(0,2).toUpperCase()}</div>
                    <div style={{flex:1,minWidth:0}}>
                      <div style={{display:"flex",alignItems:"center",gap:6,flexWrap:"wrap"}}>
                        <span style={{fontSize:15,fontWeight:600,color:TEXT}}>{u.name}</span>
                        {isMe&&<span style={{fontSize:11,fontWeight:600,color:ACCENT,background:"rgba(200,49,43,0.10)",padding:"1px 8px",borderRadius:99}}>{es?"Tú":"You"}</span>}
                      </div>
                      <div style={{fontSize:13,color:TEXT2,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"}}>{u.email}</div>
                      <div style={{fontSize:12,color:TEXT2,marginTop:4,lineHeight:1.4}}>
                        <span style={{display:"inline-flex",alignItems:"center",gap:4,fontWeight:600,color:TEXT,marginRight:6}}><i className={`ti ${r.icon}`} aria-hidden="true" style={{color:r.color}}/>{r.label}</span>
                        {summary}
                      </div>
                    </div>
                    <div style={{display:"flex",gap:6,flexShrink:0}}>
                      <button style={{...g.btnI,...iconBtn}} onClick={()=>setEd(u)} aria-label={`${t("edit",lang)}: ${u.name}`} title={t("edit",lang)}><i className="ti ti-pencil" style={{fontSize:17}}/></button>
                      {!isMe&&<button style={{...g.btnD,...iconBtn}} onClick={()=>{if(window.confirm(es?`¿Eliminar a ${u.name} del equipo?`:`Remove ${u.name} from the team?`))removeUser(u.id)}} aria-label={`${t("delete",lang)}: ${u.name}`} title={t("delete",lang)}><i className="ti ti-trash" style={{fontSize:17}}/></button>}
                    </div>
                  </div>
                );
              })}
              {users.length===0&&(
                <div style={{...ROW,padding:"16px"}}>
                  <span style={{flex:1,fontSize:15,color:TEXT2}}>{es?"Solo tú por ahora. Añade chefs o empleados para colaborar.":"Just you for now. Add chefs or employees to collaborate."}</span>
                </div>
              )}
            </div>
            <p style={FOOT}>
              {es
                ? <><b style={{color:TEXT}}>Para dar acceso:</b> crea la cuenta aquí y comparte el correo y la contraseña con esa persona. Entra en la misma dirección que usas tú.</>
                : <><b style={{color:TEXT}}>To give someone access:</b> create their account here, then share the email and password with them. They sign in at the same address you use.</>}
            </p>
          </div>

          <div>
            <h2 style={SEC}>Roles</h2>
            <div style={GRP}>
              {["admin","chef","employee"].map((k,idx)=>(
                <div key={k} style={{...ROW,padding:"10px 16px"}}>
                  {idx>0&&sep(58)}
                  {tile(RL[k].icon,RL[k].color)}
                  <div style={{flex:1}}>
                    <div style={{fontSize:15,color:TEXT}}>{RL[k].label}</div>
                    <div style={{fontSize:13,color:TEXT2}}>{RL[k].desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        );
      })()}

      {tab==="billing"&&currentUser.role==="admin"&&(()=>{
        const es = lang==="es";
        // Plan ids stay "starter" / "pro" in the database; only the names shown change.
        const PLAN_LABEL = { trial: es?"Prueba gratuita":"Free trial", starter: es?"Básico":"Basic", pro: "Premium", owner: "Premium" };
        const TIERS = [
          {
            id:"starter", name:es?"Básico":"Basic", monthly:39, yearly:390,
            tagline: es?"Para controlar el costo de tus recetas y tu inventario":"Control your recipe costs and inventory",
            features: es
              ? ["Ingredientes, recetas y sub-recetas ilimitados","Costo por porción con % de merma","Inventario y registro de mermas","Escáner de facturas con IA: hasta 20 al mes","Fichas de receta en PDF y exportar a Excel","Hasta 3 miembros del equipo"]
              : ["Unlimited ingredients, recipes and sub-recipes","Cost per portion with waste %","Inventory counts and waste log","AI invoice scanner: up to 20 a month","PDF recipe cards and Excel export","Up to 3 team members"],
          },
          {
            id:"pro", name:"Premium", monthly:69, yearly:690,
            tagline: es?"Para ver tu food cost real y ganar más por plato":"See your real food cost and earn more per dish",
            features: es
              ? ["Todo lo del plan Básico","Escáner de facturas sin límite","Ventas: sube el reporte de tu POS","Food cost real y teórico por período","Ingeniería de menú","Alertas de subida de precios","Miembros del equipo ilimitados"]
              : ["Everything in Basic","Unlimited invoice scanning","Sales: upload your POS report","Real and theoretical food cost by period","Menu engineering","Price-rise alerts","Unlimited team members"],
          },
        ];
        const now = Date.now();
        const trialEnd = billing?.trialEndsAt ? new Date(billing.trialEndsAt).getTime() : null;
        const trialDays = trialEnd ? Math.max(0, Math.ceil((trialEnd-now)/86400000)) : null;
        const st = billing?.status;
        const liveSub = !!billing?.hasSub && ["active","trialing","past_due"].includes(st);
        const ended = readOnly;
        const fmtDate = (d) => new Date(d).toLocaleDateString(es?"es":"en",{day:"numeric",month:"long",year:"numeric"});
        const badge = ended ? [es?"Vencido":"Expired",FC_ERR,"rgba(196,43,28,0.10)"]
          : st==="past_due" ? [es?"Pago pendiente":"Payment due",FC_WARN,"rgba(157,93,0,0.12)"]
          : [es?"Activo":"Active",FC_OK,"rgba(15,123,15,0.10)"];
        const RETURN_MSG = {
          success: [FC_OK,"ti-circle-check",es?"¡Gracias! Recibimos tu pago. Tu plan se activa en unos segundos.":"Thank you! We received your payment. Your plan turns on in a few seconds."],
          cancel:  [TEXT2,"ti-info-circle",es?"No se completó el pago. No se hizo ningún cargo.":"Payment was not completed. You were not charged."],
          portal:  [TEXT2,"ti-info-circle",es?"Listo. Los cambios de tu suscripción pueden tardar unos segundos en verse aquí.":"Done. Changes to your subscription can take a few seconds to show here."],
        };
        return (
          <div style={PAGE}>
            {billingReturn&&RETURN_MSG[billingReturn]&&(
              <div role="status" style={{...GRP,display:"flex",alignItems:"center",gap:10,padding:"12px 16px"}}>
                <i className={`ti ${RETURN_MSG[billingReturn][1]}`} aria-hidden="true" style={{fontSize:20,color:RETURN_MSG[billingReturn][0]}}/>
                <span style={{flex:1,fontSize:14,color:TEXT,lineHeight:1.4}}>{RETURN_MSG[billingReturn][2]}</span>
                <button onClick={()=>setBillingReturn(null)} aria-label={es?"Cerrar":"Close"} style={{border:"none",background:"none",cursor:"pointer",color:TEXT2,fontSize:18,padding:4}}><i className="ti ti-x" aria-hidden="true"/></button>
              </div>
            )}
            <div>
              <h2 style={SEC}>{es?"Plan actual":"Current plan"}</h2>
              <div style={GRP}>
                <div style={{...ROW,padding:"14px 16px"}}>
                  {tile("ti-credit-card",ACCENT)}
                  <div style={{flex:1,minWidth:0}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,flexWrap:"wrap"}}>
                      <span style={{fontSize:17,fontWeight:600,color:TEXT}}>{PLAN_LABEL[plan]||plan}</span>
                      <span style={{fontSize:11,fontWeight:600,color:badge[1],background:badge[2],padding:"2px 8px",borderRadius:99}}>{badge[0]}</span>
                    </div>
                    <div style={{fontSize:13,color:TEXT2,marginTop:2,lineHeight:1.4}}>
                      {ended
                        ? (plan==="trial"
                            ? (es?"Tu prueba gratis terminó. Tus datos siguen guardados: puedes verlos, y para editar elige un plan.":"Your free trial has ended. Your data is safe: you can still see it, and to edit again pick a plan.")
                            : (es?"Tu suscripción terminó. Tus datos siguen guardados: puedes verlos, y para editar elige un plan.":"Your subscription has ended. Your data is safe: you can still see it, and to edit again pick a plan."))
                        : st==="past_due"
                        ? (es?"No pudimos cobrar tu último pago. Actualiza tu tarjeta en Administrar suscripción.":"We could not charge your last payment. Update your card in Manage subscription.")
                        : plan==="trial"
                        ? (trialDays!==null
                            ? (es?`Te ${trialDays===1?"queda 1 día":`quedan ${trialDays} días`} de prueba gratis con todo lo de Premium. Elige un plan para seguir.`:`${trialDays===1?"1 day":`${trialDays} days`} left in your free trial with everything in Premium. Pick a plan to continue.`)
                            : (es?"Prueba gratuita de 14 días con todo lo de Premium. Elige un plan para seguir.":"14-day free trial with everything in Premium. Pick a plan to continue."))
                        : plan==="starter"
                        ? (es?"Hasta 3 miembros · Todas las funciones del plan Básico.":"Up to 3 team members · All Basic features.")
                        : (es?"Miembros ilimitados · Todas las funciones Premium.":"Unlimited members · All Premium features.")}
                      {liveSub&&billing.periodEnd&&!ended&&st!=="past_due"&&(
                        <div style={{marginTop:2}}>{(billing.interval==="year"?(es?"Pago anual":"Billed yearly"):(es?"Pago mensual":"Billed monthly"))+" · "+(es?"se renueva el ":"renews on ")+fmtDate(billing.periodEnd)}</div>
                      )}
                    </div>
                  </div>
                </div>
                {liveSub&&(
                  <div style={{...ROW,padding:"12px 16px",flexWrap:"wrap"}}>
                    {sep(16)}
                    <span style={{flex:"1 1 200px",fontSize:13,color:TEXT2,lineHeight:1.4}}>{es?"Cambia de plan, actualiza tu tarjeta, descarga facturas o cancela.":"Change plan, update your card, download invoices or cancel."}</span>
                    <button style={{...g.btnS}} disabled={!!billBusy} onClick={()=>openBilling({action:"portal"},"portal")}>
                      <i className="ti ti-external-link" aria-hidden="true"/>{billBusy==="portal"?(es?"Abriendo…":"Opening…"):(es?"Administrar suscripción":"Manage subscription")}
                    </button>
                  </div>
                )}
                {(plan==="trial"||plan==="starter")&&(
                  <div style={{...ROW,padding:"12px 16px"}}>
                    {sep(16)}
                    <span style={{flex:1,fontSize:15,color:TEXT}}>{es?"Miembros del equipo":"Team members"}</span>
                    <div style={{display:"flex",alignItems:"center",gap:10}}>
                      <div aria-hidden="true" style={{width:80,height:6,background:"#E5E5EA",borderRadius:99,overflow:"hidden"}}>
                        <div style={{width:`${Math.min(users.length/3*100,100)}%`,height:"100%",background:users.length>=3?ACCENT:FC_OK,borderRadius:99}}/>
                      </div>
                      <span style={{fontSize:15,color:TEXT2}}>{users.length} {es?"de":"of"} 3</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div>
              <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12,flexWrap:"wrap",marginBottom:8}}>
                <h2 style={{...SEC,margin:0}}>{es?"Planes":"Plans"}</h2>
                <div role="group" aria-label={es?"Forma de pago":"Billing period"} style={{display:"inline-flex",background:"#E5E5EA",borderRadius:9,padding:2}}>
                  {[[false,es?"Mensual":"Monthly"],[true,es?"Anual · 2 meses gratis":"Yearly · 2 months free"]].map(([y,l])=>(
                    <button key={String(y)} aria-pressed={billYearly===y} onClick={()=>setBillYearly(y)}
                      style={{border:"none",cursor:"pointer",borderRadius:7,padding:"6px 12px",fontSize:13,fontWeight:billYearly===y?600:500,background:billYearly===y?SURF:"transparent",color:TEXT,boxShadow:billYearly===y?"0 1px 2px rgba(0,0,0,0.12)":"none",fontFamily:"inherit"}}>{l}</button>
                  ))}
                </div>
              </div>
              <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(240px,1fr))",gap:12}}>
                {TIERS.map(tier=>{
                  const isCurrent = plan===tier.id && !ended;
                  return (
                    <div key={tier.id} style={{...GRP,border:`${isCurrent?2:1}px solid ${isCurrent?ACCENT:BDR}`,display:"flex",flexDirection:"column"}}>
                      <div style={{padding:"16px 18px 14px"}}>
                        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8}}>
                          <span style={{fontSize:17,fontWeight:600,color:TEXT}}>{tier.name}</span>
                          {isCurrent&&<span style={{fontSize:11,fontWeight:600,color:"#fff",background:ACCENT,padding:"2px 8px",borderRadius:99}}>{es?"Tu plan":"Your plan"}</span>}
                        </div>
                        <div style={{display:"flex",alignItems:"baseline",gap:2,margin:"6px 0 4px"}}>
                          <span style={{fontSize:32,fontWeight:700,color:TEXT,letterSpacing:-0.5}}>${billYearly?tier.yearly:tier.monthly}</span>
                          <span style={{fontSize:13,color:TEXT2}}>{billYearly?(es?"/año":"/year"):(es?"/mes":"/month")}</span>
                        </div>
                        {billYearly&&<div style={{fontSize:12,color:FC_OK,fontWeight:600,marginBottom:4}}>{es?`Equivale a $${(tier.yearly/12).toFixed(2)}/mes · ahorras $${tier.monthly*12-tier.yearly}`:`Works out to $${(tier.yearly/12).toFixed(2)}/month · save $${tier.monthly*12-tier.yearly}`}</div>}
                        <div style={{fontSize:13,color:TEXT2,lineHeight:1.4}}>{tier.tagline}</div>
                      </div>
                      <ul style={{listStyle:"none",margin:0,padding:"12px 18px",borderTop:`1px solid ${BDR}`,flex:1,display:"flex",flexDirection:"column",gap:8}}>
                        {tier.features.map((f,i)=>{
                          const soon = f.includes("coming soon") || f.includes("próximamente");
                          return (
                            <li key={i} style={{display:"flex",alignItems:"flex-start",gap:8,fontSize:13,color:soon?TEXT2:TEXT,lineHeight:1.4}}>
                              <i className={soon?"ti ti-clock":"ti ti-check"} aria-hidden="true" style={{color:soon?TEXT2:FC_OK,fontSize:15,marginTop:1,flexShrink:0}}/>
                              <span>{f}</span>
                            </li>
                          );
                        })}
                      </ul>
                      <div style={{padding:"12px 18px 16px"}}>
                        {isCurrent
                          ? <div style={{fontSize:13,color:TEXT2,textAlign:"center",padding:"8px 0"}}><i className="ti ti-check" aria-hidden="true" style={{color:FC_OK,marginRight:4}}/>{es?"Este es tu plan actual":"This is your current plan"}</div>
                          : <button style={{...(tier.id==="starter"&&plan==="pro"?g.btnS:g.btnP),width:"100%",justifyContent:"center"}} disabled={!!billBusy} onClick={()=>openBilling({action:"checkout",plan:tier.id,interval:billYearly?"year":"month"},tier.id)}>{billBusy===tier.id
                              ? <>{es?"Abriendo…":"Opening…"}</>
                              : ended&&plan===tier.id
                              ? <>{es?`Reactivar ${tier.name}`:`Reactivate ${tier.name}`}</>
                              : tier.id==="starter"&&plan==="pro"
                              ? <>{es?`Cambiar a ${tier.name}`:`Switch to ${tier.name}`}</>
                              : <><i className="ti ti-arrow-up" aria-hidden="true"/>{es?`Mejorar a ${tier.name}`:`Upgrade to ${tier.name}`}</>}</button>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <h2 style={SEC}>{es?"Próximamente":"Coming soon"}</h2>
              <div style={GRP}>
                <div style={{...ROW,padding:"12px 16px",flexWrap:"wrap"}}>
                  {tile("ti-device-desktop","#636366")}
                  <div style={{flex:"1 1 200px",minWidth:0}}>
                    <div style={{fontSize:15,color:TEXT}}>{es?"Pantalla de cocina (KDS)":"Kitchen Display System (KDS)"}</div>
                    <div style={{fontSize:13,color:TEXT2,lineHeight:1.4}}>{es?"Conecta ChefCost a tu POS y manda las órdenes a la pantalla de cocina en tiempo real, con el costo de cada ticket.":"Connect ChefCost to your POS and send orders to the kitchen screen in real time, with food cost per ticket."}</div>
                  </div>
                  <button style={{...g.btnS,minHeight:36,padding:"6px 14px"}} onClick={()=>alert(es?"¡Te avisamos cuando el KDS esté listo!":"We'll let you know when KDS is ready!")}><i className="ti ti-bell" aria-hidden="true"/>{es?"Avisarme":"Notify me"}</button>
                </div>
              </div>
              <p style={{...FOOT,textAlign:"center"}}>{es?"¿Preguntas sobre tu plan? ":"Questions about your plan? "}<b style={{color:TEXT}}>soporte@chefcostapp.com</b></p>
            </div>
          </div>
        );
      })()}

      {(editU||addNew)&&<UserModal user={editU} isNew={addNew} onSave={saveUser} onClose={()=>{setEd(null);setAN(false);}} MODS={MODS} lang={lang}/>}
    </div>
  );
}

function UserModal({user:init,isNew,onSave,onClose,MODS,lang}) {
  const blank={id:Date.now(),name:"",email:"",password:"",role:"employee",avatar:"",permissions:{dashboard:"view",ingredients:"view",recipes:"view",invoices:null,inventory:"edit",wastelog:null,shopping:null}};
  const [f,setF]=useState(init||blank);
  const [np,setNP]=useState("");
  const [showPwd,setShowPwd]=useState(false);
  const [err,setErr]=useState("");
  const sf=(k,v)=>setF(x=>({...x,[k]:v}));
  const sp=(mod,val)=>setF(x=>({...x,permissions:{...x.permissions,[mod]:val}}));
  // cycle through none→view→edit
  const cyclePerms=(mod)=>{
    const cur=f.permissions[mod]||null;
    const next=cur===null?"view":cur==="view"?"edit":null;
    sp(mod,next);
  };
  function save(){
    setErr("");
    if(!f.name.trim()){setErr(lang==="en"?"Name is required":"El nombre es requerido");return;}
    if(!f.email.trim()){setErr(lang==="en"?"Email is required":"El email es requerido");return;}
    if(isNew&&!f.password.trim()){setErr(lang==="en"?"Password is required":"La contraseña es requerida");return;}
    if(isNew&&f.password.length<6){setErr(lang==="en"?"Password must be at least 6 characters":"La contraseña debe tener al menos 6 caracteres");return;}
    const u={...f};
    if(!isNew&&np.trim()){u.password=np;}
    if(!u.avatar)u.avatar=u.name.split(" ").map(w=>w[0]).join("").toUpperCase().slice(0,2);
    onSave(u);
  }
  const ROLE_PRESETS={
    chef:{dashboard:"view",ingredients:"edit",recipes:"edit",invoices:"view",inventory:"edit",wastelog:"edit",shopping:"view"},
    employee:{dashboard:"view",ingredients:"view",recipes:"view",invoices:null,inventory:"edit",wastelog:"edit",shopping:"view"},
  };
  const permState=(mod)=>f.permissions[mod]||null;
  const permLabel=(v)=>v===null?(lang==="en"?"No access":"Sin acceso"):v==="view"?(lang==="en"?"View only":"Solo ver"):(lang==="en"?"View & edit":"Ver y editar");
  const permColor=(v)=>v===null?TEXT2:v==="view"?"#0062CC":ACCENT;
  const permBg=(v)=>v===null?"transparent":v==="view"?"rgba(0,98,204,0.10)":"rgba(200,49,43,0.08)";
  const permIcon=(v)=>v===null?"ti-ban":v==="view"?"ti-eye":"ti-pencil";
  return (
    <div style={g.modal}>
      <div style={{...g.mbox,maxWidth:480}} onClick={e=>e.stopPropagation()}>
        {/* Header */}
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <div>
            <div style={{fontSize:17,fontWeight:600}}>{isNew?(lang==="en"?"Add team member":"Añadir miembro"):(lang==="en"?"Edit member":"Editar miembro")}</div>
            {isNew&&<div style={{fontSize:11,color:TEXT2,marginTop:2}}>{lang==="en"?"They'll log in with these credentials at the same URL":"Usarán estas credenciales para entrar a la misma URL"}</div>}
          </div>
          <button style={g.btnS} onClick={onClose}><i className="ti ti-x"/></button>
        </div>

        {/* Name & Email */}
        <div style={{display:"flex",gap:10}}>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{t("name",lang)}</label>
            <input style={g.inp} value={f.name} placeholder={lang==="en"?"Full name":"Nombre completo"} onChange={e=>sf("name",e.target.value)}/>
          </div>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{t("email",lang)}</label>
            <input style={g.inp} type="email" value={f.email} placeholder="email@restaurante.com" onChange={e=>sf("email",e.target.value)}/>
          </div>
        </div>

        {/* Password & Role */}
        <div style={{display:"flex",gap:10}}>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{isNew?(lang==="en"?"Password":"Contraseña"):(lang==="en"?"New password (optional)":"Nueva contraseña (opcional)")}</label>
            <div style={{position:"relative"}}>
              <input style={{...g.inp,paddingRight:36}} type={showPwd?"text":"password"} placeholder="••••••••" value={isNew?f.password:np} onChange={e=>isNew?sf("password",e.target.value):setNP(e.target.value)}/>
              <button type="button" style={{position:"absolute",right:8,top:"50%",transform:"translateY(-50%)",background:"none",border:"none",color:TEXT2,cursor:"pointer",padding:2}} onClick={()=>setShowPwd(p=>!p)}>
                <i className={`ti ${showPwd?"ti-eye-off":"ti-eye"}`} style={{fontSize:13}}/>
              </button>
            </div>
          </div>
          <div style={{flex:1,display:"flex",flexDirection:"column",gap:5}}>
            <label style={g.lbl}>{t("role",lang)}</label>
            <select style={{...g.sel,width:"100%"}} value={f.role} onChange={e=>{
              const role=e.target.value;
              sf("role",role);
              if(ROLE_PRESETS[role])setF(x=>({...x,role,permissions:{...ROLE_PRESETS[role]}}));
            }}>
              <option value="admin">Admin</option>
              <option value="chef">Chef</option>
              <option value="employee">{lang==="en"?"Employee":"Empleado"}</option>
            </select>
          </div>
        </div>

        {/* Permissions — toggle buttons */}
        {f.role!=="admin"
          ? <div style={{background:SURF2,borderRadius:12,padding:"14px 16px",display:"flex",flexDirection:"column",gap:4}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
                <div style={{fontSize:12,fontWeight:600}}><i className="ti ti-lock" style={{marginRight:6,color:ACCENT}}/>{lang==="en"?"Module permissions":"Permisos por módulo"}</div>
                <div style={{display:"flex",gap:4}}>
                  {Object.keys(ROLE_PRESETS).map(r=>(
                    <button key={r} style={{fontSize:9,padding:"3px 8px",borderRadius:6,border:`1px solid ${BDR}`,background:SURF,color:TEXT2,cursor:"pointer",fontWeight:600,textTransform:"capitalize"}} onClick={()=>setF(x=>({...x,permissions:{...ROLE_PRESETS[r]}}))}>{lang==="en"?`Use ${r} preset`:`Usar preset ${r}`}</button>
                  ))}
                </div>
              </div>
              <div style={{fontSize:10,color:TEXT2,marginBottom:4}}>{lang==="en"?"Click to cycle: No access → View → Edit":"Clic para cambiar: Sin acceso → Ver → Editar"}</div>
              {MODS.map(mod=>{
                const v=permState(mod.id);
                return (
                  <button key={mod.id} type="button" onClick={()=>cyclePerms(mod.id)} style={{display:"flex",alignItems:"center",justifyContent:"space-between",padding:"8px 10px",borderRadius:8,border:`1px solid ${v?`${permColor(v)}33`:BDR}`,background:permBg(v),cursor:"pointer",textAlign:"left"}}>
                    <div style={{display:"flex",alignItems:"center",gap:8,fontSize:12}}>
                      <i className={`ti ${mod.icon}`} style={{color:v?permColor(v):TEXT2,fontSize:13,width:16,textAlign:"center"}}/>
                      <span style={{color:v?TEXT:TEXT2,fontWeight:v?500:400}}>{mod.label}</span>
                    </div>
                    <span style={{display:"inline-flex",alignItems:"center",gap:4,fontSize:10,fontWeight:600,color:permColor(v),background:`${permColor(v)}15`,padding:"3px 8px",borderRadius:99}}>
                      <i className={`ti ${permIcon(v)}`} style={{fontSize:9}}/>{permLabel(v)}
                    </span>
                  </button>
                );
              })}
            </div>
          : <div style={{background:"rgba(200,49,43,0.04)",border:"1px solid rgba(200,49,43,0.15)",borderRadius:8,padding:"10px 14px",fontSize:12,color:ACCENT}}>
              <i className="ti ti-shield-check" style={{marginRight:6}}/>{lang==="en"?"Admin has full access to all modules":"El admin tiene acceso completo a todos los módulos"}
            </div>
        }

        {err&&<div style={{fontSize:11,color:FC_ERR,background:"rgba(196,43,28,0.06)",border:"1px solid rgba(196,43,28,0.2)",borderRadius:8,padding:"8px 12px"}}><i className="ti ti-alert-circle" style={{marginRight:6}}/>{err}</div>}

        <div style={{display:"flex",gap:10}}>
          <button style={{...g.btnP,flex:1,justifyContent:"center"}} onClick={save}><i className="ti ti-check"/>{t("save",lang)}</button>
          <button style={g.btnS} onClick={onClose}>{t("cancel",lang)}</button>
        </div>
      </div>
    </div>
  );
}

// Under each invoice line: is it a new ingredient, how will the price change, or why it won't update.
function InvoiceMatchNote({ item, ingredients, lang, currency }) {
  const name = (item.name || "").trim().toLowerCase();
  if (!name) return null;
  const ex = ingredients.find(i => i.name.toLowerCase() === name);
  const st = { fontSize:10, marginTop:3, lineHeight:1.35, maxWidth:240, whiteSpace:"normal" };
  if (!ex) return <div style={{ ...st, color:TEXT2 }}>{lang==="en" ? "New ingredient" : "Ingrediente nuevo"}</div>;
  const plan = invoiceUpdatePlan(item, ex);
  if (!plan.ok) return (
    <div style={{ ...st, color:FC_ERR }}>
      <i className="ti ti-alert-triangle" style={{ marginRight:3 }}/>
      {plan.reason === "noprice"
        ? (lang==="en" ? "No price: won't update the ingredient." : "Sin precio: no se actualizará el ingrediente.")
        : (lang==="en"
            ? `Won't update "${ex.name}": this unit can't be converted to ${ex.unit_use}. Add the package contents and their unit.`
            : `No se actualizará "${ex.name}": esta unidad no se convierte a ${ex.unit_use}. Agrega el contenido del empaque y su unidad.`)}
    </div>
  );
  const before = getCostPerBaseUnit(ex), after = plan.costPerUse;
  const big = before > 0 && (after / before > 3 || after / before < 1/3);
  return (
    <div style={{ ...st, color: big ? FC_WARN : TEXT2 }}>
      {big && <i className="ti ti-alert-triangle" style={{ marginRight:3 }}/>}
      {lang==="en" ? "Updates" : "Actualiza"} ({ex.unit_use}): {currency}{before.toFixed(3)} → {currency}{after.toFixed(3)}
      {big ? (lang==="en" ? " — big change, check the units" : " — cambio grande, revisa las unidades") : ""}
    </div>
  );
}

// ─── MOBILE BOTTOM NAV ────────────────────────────────────────────────────────
const MOBILE_NAV_ITEMS = [
  { id:"dashboard",   icon:"ti-layout-dashboard", es:"Inicio",     en:"Home" },
  { id:"recipes",     icon:"ti-book",             es:"Recetas",    en:"Recipes" },
  { id:"inventory",   icon:"ti-box",              es:"Inventario", en:"Inventory" },
  { id:"invoices",    icon:"ti-receipt",          es:"Facturas",   en:"Invoices" },
  { id:"__more__",    icon:"ti-dots",             es:"Más",        en:"More" },
];
const MORE_ITEMS = [
  { id:"ingredients", icon:"ti-basket",       es:"Ingredientes", en:"Ingredients" },
  { id:"wastelog",    icon:"ti-trash",        es:"Desperdicio",  en:"Waste Log" },
  { id:"sales",       icon:"ti-chart-bar",    es:"Ventas",       en:"Sales" },
  { id:"settings",    icon:"ti-settings",     es:"Configuración",en:"Settings" },
];

function MobileBottomNav({ page, setPage, lang, pendingShopping }) {
  const [showMore, setShowMore] = useState(false);
  const isMorePage = MORE_ITEMS.some(i=>i.id===page);

  function navTo(id) {
    setPage(id);
    setShowMore(false);
  }

  return (
    <>
      {/* More drawer */}
      {showMore && (
        <div style={{ position:"fixed", inset:0, zIndex:99 }} onClick={()=>setShowMore(false)}>
          <div style={{ position:"fixed", bottom:"calc(64px + env(safe-area-inset-bottom))", left:8, right:8, background:SURF, borderRadius:14, overflow:"hidden", padding:"4px 0", boxShadow:"0 8px 30px rgba(0,0,0,0.15)", zIndex:100 }}
            onClick={e=>e.stopPropagation()}>
            {MORE_ITEMS.map(item=>{
              const active = page===item.id;
              return (
                <div key={item.id} style={{ display:"flex", alignItems:"center", gap:14, padding:"0 18px", minHeight:48, cursor:"pointer", background:active?"rgba(200,49,43,0.08)":"transparent" }}
                  onClick={()=>navTo(item.id)}>
                  <i className={`ti ${item.icon}`} style={{ fontSize:20, color:ACCENT }}/>
                  <span style={{ fontSize:16, color:active?ACCENT:TEXT, fontWeight:active?600:400 }}>{lang==="es"?item.es:item.en}</span>
                  {item.id==="shopping"&&pendingShopping>0&&<span style={{marginLeft:"auto",background:ACCENT,color:"#fff",fontSize:10,fontWeight:700,borderRadius:99,minWidth:18,height:18,display:"flex",alignItems:"center",justifyContent:"center",padding:"0 5px"}}>{pendingShopping}</span>}
                </div>
              );
            })}
          </div>
        </div>
      )}
      {/* Bottom bar */}
      <div style={{ position:"fixed", bottom:0, left:0, right:0, background:"rgba(249,249,249,0.94)", backdropFilter:"saturate(180%) blur(20px)", WebkitBackdropFilter:"saturate(180%) blur(20px)", borderTop:"1px solid #D8D8DC", display:"flex", zIndex:100, paddingBottom:"env(safe-area-inset-bottom)", boxSizing:"content-box", height:56 }}>
        {MOBILE_NAV_ITEMS.map(item=>{
          const isMore = item.id==="__more__";
          const active = isMore ? (showMore||isMorePage) : page===item.id;
          return (
            <div key={item.id} style={{ flex:1, display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center", padding:"6px 2px", cursor:"pointer", background:"transparent", position:"relative" }}
              onClick={()=>{ if(isMore){ setShowMore(v=>!v); } else { setPage(item.id); setShowMore(false); } }}>
              <i className={`ti ${item.icon}`} style={{ fontSize:24, color:active?ACCENT:TEXT2, marginBottom:1 }}/>
              {item.id==="shopping"&&pendingShopping>0&&<span style={{position:"absolute",top:4,right:"calc(50% - 14px)",background:ACCENT,color:"#fff",fontSize:9,fontWeight:700,borderRadius:99,minWidth:16,height:16,display:"flex",alignItems:"center",justifyContent:"center",padding:"0 4px"}}>{pendingShopping}</span>}
              <span style={{ fontSize:10, fontWeight:active?600:500, color:active?ACCENT:TEXT2, textAlign:"center", lineHeight:1.2 }}>{lang==="es"?item.es:item.en}</span>
            </div>
          );
        })}
      </div>
    </>
  );
}

// ─── ROOT ─────────────────────────────────────────────────────────────────────
export default function App() {
  const isMobile = useIsMobile();
  // The session is kept by Supabase Auth. The old "chefcost_user" copy (which held the password) is removed.
  const [currentUser, setUserState] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  function setUser(u) {
    setUserState(u);
    if (!u) { supabase.auth.signOut(); setPage("dashboard"); }
  }
  useEffect(() => {
    try { localStorage.removeItem("chefcost_user"); } catch(e) {}
    loadProfile().then(p => setUserState(p)).catch(() => {}).finally(() => setAuthReady(true));
    const { data: sub } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") setUserState(null); });
    return () => sub.subscription.unsubscribe();
  }, []);
  const [users,       setUsers]       = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [recipes,     setRecipes]     = useState([]);
  const [invoices,    setInvoices]    = useState([]);
  const [lang,        setLang]        = useState(() => {
    try { const saved = localStorage.getItem("chefcost_lang"); if (saved === "es" || saved === "en") return saved; } catch(e) {}
    return (navigator.language || "").toLowerCase().startsWith("es") ? "es" : "en";
  });
  const [currency,    setCurrency]    = useState("$");
  const [unitSystem,  setUnitSystem]  = useState("imperial");
  const [mainSupplier, setMainSupplier] = useState("Restaurant Depot");
  const [pendingShopping, setPendingShopping] = useState(0);
  const [shoppingSubmitted, setShoppingSubmitted] = useState(false);
  const [shoppingSubmittedBy, setShoppingSubmittedBy] = useState("");
  const [restaurantName, setRestaurantName] = useState("");
  const [restaurantLogo, setRestaurantLogo] = useState(null);
  const [plan, setPlan] = useState("trial"); // "trial" | "starter" | "pro"
  const [billing, setBilling] = useState(null); // Stripe state of the restaurant (SQL 11); null until known
  const [billingReturn, setBillingReturn] = useState(null); // "success" | "cancel" | "portal" after coming back from Stripe
  const [openInvoiceId, setOpenInvoiceId] = useState(null); // open Invoices on this invoice (from a price change)
  const [settingsTab, setSettingsTab] = useState(null); // open Settings on a given tab (e.g. "billing")
  const [inventoryDate, setInventoryDate] = useState(""); // YYYY-MM-DD
  const [page,        setPage]        = useState("dashboard");
  const [dbLoading,   setDbLoading]   = useState(true);
  const [dbError,     setDbError]     = useState(null);
  const [onboardingDone, setOnboardingDone] = useState(false);
  useEffect(() => {
    try { setOnboardingDone(!!localStorage.getItem("chefcost_ob_" + (currentUser?.restaurant_id || ""))); } catch(e) {}
  }, [currentUser?.restaurant_id]);

  // Load all data from Supabase on first mount (only when logged in)
  useEffect(() => {
    if (!currentUser) { setDbLoading(false); return; }
    async function loadAll() {
      try {
        const rid = currentUser?.restaurant_id;
        if (!rid) throw new Error("User has no restaurant assigned.");
        const [ingRes, recRes, invRes, usrRes, setRes] = await Promise.all([
          supabase.from("ingredients").select("*").eq("restaurant_id", rid).order("id"),
          supabase.from("recipes").select("*").eq("restaurant_id", rid).order("id"),
          supabase.from("invoices").select("*").eq("restaurant_id", rid).order("date", { ascending: false }),
          supabase.from("app_users").select(USER_COLS).eq("restaurant_id", rid).order("id"),
          supabase.from("app_settings").select("*").eq("restaurant_id", rid).single(),
        ]);
        const shopRes = await supabase.from("shopping_list").select("id").eq("restaurant_id", rid).eq("checked", false);
        if (ingRes.error) throw ingRes.error;
        if (recRes.error) throw recRes.error;
        if (invRes.error) throw invRes.error;
        if (usrRes.error) throw usrRes.error;

        setIngredients(ingRes.data || []);
        setRecipes((recRes.data || []).map(r => ({
          ...r,
          ingredients: r.ingredients || [],
          steps: r.steps || [],
          allergens: r.allergens || [],
        })));
        setInvoices(invRes.data || []);
        setUsers(usrRes.data || []);
        if (setRes.data) {
          setLang(setRes.data.lang || "en");
          setMainSupplier(setRes.data.main_supplier || "Restaurant Depot");
          if (setRes.data.currency) setCurrency(setRes.data.currency);
          if (setRes.data.unit_system) setUnitSystem(setRes.data.unit_system);
          if (setRes.data.inventory_date) setInventoryDate(setRes.data.inventory_date);
        }
        if (!shopRes.error && shopRes.data) {
          setPendingShopping(shopRes.data.length);
        }
        // Load shopping submitted state
        const subRes = await supabase.from("app_settings").select("shopping_submitted,shopping_submitted_by").eq("restaurant_id", rid).single();
        if (!subRes.error && subRes.data) {
          setShoppingSubmitted(subRes.data.shopping_submitted||false);
          setShoppingSubmittedBy(subRes.data.shopping_submitted_by||"");
        }
        // Load restaurant name + plan
        let restRes = await supabase.from("restaurants").select("name,logo," + BILL_COLS).eq("id", rid).single();
        if (restRes.error) restRes = await supabase.from("restaurants").select("name,plan,logo").eq("id", rid).single();
        if (restRes.error) restRes = await supabase.from("restaurants").select("name,plan").eq("id", rid).single();
        if (!restRes.error && restRes.data) {
          setRestaurantName(restRes.data.name || "");
          setRestaurantLogo(restRes.data.logo || null);
          setPlan(restRes.data.plan || "trial");
          setBilling(toBilling(restRes.data));
        }
      } catch (e) {
        setDbError(e.message || String(e));
      } finally {
        setDbLoading(false);
      }
    }
    setDbLoading(true);
    setDbError(null);
    loadAll();
  // Re-run when someone logs in (or switches restaurant), not only on first page load.
  }, [currentUser?.restaurant_id]);

  // Plan and payment state, read again after coming back from Stripe (the webhook may take a few seconds).
  async function refreshBilling() {
    const rid = currentUser?.restaurant_id;
    if (!rid) return;
    const r = await supabase.from("restaurants").select(BILL_COLS).eq("id", rid).single();
    if (!r.error && r.data) { setPlan(r.data.plan || "trial"); setBilling(toBilling(r.data)); }
  }
  useEffect(() => {
    if (!currentUser?.restaurant_id) return;
    let back = null;
    try { back = new URLSearchParams(window.location.search).get("billing"); } catch(e) {}
    if (!["success","cancel","portal"].includes(back)) return;
    try { window.history.replaceState(null, "", window.location.pathname); } catch(e) {}
    setBillingReturn(back);
    setPage("settings");
    const timers = [2000, 5000, 10000, 20000].map(ms => setTimeout(refreshBilling, ms));
    return () => timers.forEach(clearTimeout);
  }, [currentUser?.restaurant_id]);

  function completeOnboarding() {
    try { localStorage.setItem("chefcost_ob_" + (currentUser?.restaurant_id||""), "1"); } catch(e) {}
    setOnboardingDone(true);
  }

  const readOnly = !!currentUser && isReadOnly(plan, billing);
  READ_ONLY = readOnly;
  READ_ONLY_LANG = lang;

  const canAccess = (id) => !currentUser ? false : currentUser.role==="admin" ? true : !!currentUser.permissions[id];
  const canEdit   = (id) => !currentUser ? false : currentUser.role==="admin" ? true : currentUser.permissions[id]==="edit";
  VIEW_ONLY = !!currentUser && page!=="settings" && !canEdit(page);

  const ctx = { currentUser, setUser, users, setUsers, ingredients, setIngredients, recipes, setRecipes, invoices, setInvoices, lang, setLang, currency, setCurrency, unitSystem, setUnitSystem, mainSupplier, setMainSupplier, pendingShopping, setPendingShopping, setPage, shoppingSubmitted, setShoppingSubmitted, shoppingSubmittedBy, setShoppingSubmittedBy, restaurantName, setRestaurantName, restaurantLogo, setRestaurantLogo, plan, setPlan, inventoryDate, setInventoryDate, billing, refreshBilling, billingReturn, setBillingReturn, readOnly, settingsTab, setSettingsTab, openInvoiceId, setOpenInvoiceId, viewOnly: VIEW_ONLY };

  const PAGES = { dashboard:<Dashboard/>, ingredients:<Ingredients/>, recipes:<Recipes/>, invoices:<Invoices/>, inventory:<Inventory/>, wastelog:<WasteLog/>, shopping:<ShoppingList/>, sales: hasPremium(plan) ? <Sales/> : <PremiumLock
      title={lang==="en"?"Sales is part of the Premium plan":"Ventas es parte del plan Premium"}
      text={lang==="en"?"Upload your POS sales report and see what you really spend on food compared with what your recipes say.":"Sube el reporte de ventas de tu POS y ve cuánto gastas de verdad en comida comparado con lo que dicen tus recetas."}
      points={lang==="en"?["Real and theoretical food cost by period","Menu engineering: which dishes to promote, fix or remove","Works with Square or any other POS"]:["Food cost real y teórico por período","Ingeniería de menú: qué platos promover, arreglar o quitar","Funciona con Square o cualquier otro POS"]}/>, settings:<Settings/> };
  const visibleNav = [...NAV.filter(n=>canAccess(n.id)), { id:"settings", icon:"ti-settings", es:"Configuración", en:"Settings" }];

  if (dbLoading) {
    return (
      <div style={{ minHeight:"100vh", background:BG, color:TEXT, display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',system-ui,sans-serif" }}>
        <div style={{ textAlign:"center" }}>
          <div style={{ width:32, height:32, border:`3px solid ${BDR}`, borderTop:`3px solid ${ACCENT}`, borderRadius:"50%", animation:"spin 0.8s linear infinite", margin:"0 auto 14px" }}/>
          <div style={{ fontSize:13, color:TEXT2 }}>Conectando con la base de datos...</div>
        </div>
        <style>{`@keyframes spin { to { transform:rotate(360deg); } }`}</style>
      </div>
    );
  }

  if (dbError) {
    return (
      <div style={{ minHeight:"100vh", background:BG, color:TEXT, display:"flex", alignItems:"center", justifyContent:"center", fontFamily:"-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',system-ui,sans-serif", padding:20 }}>
        <div style={{ textAlign:"center", maxWidth:400 }}>
          <i className="ti ti-alert-triangle" style={{ fontSize:36, color:"#C42B1C", display:"block", marginBottom:12 }}/>
          <div style={{ fontSize:14, fontWeight:700, marginBottom:6 }}>Error de conexión con la base de datos</div>
          <div style={{ fontSize:12, color:TEXT2 }}>{dbError}</div>
        </div>
      </div>
    );
  }

  return (
    <AppCtx.Provider value={ctx}>
      <ToastProvider>
      <ReadOnlyNotice/>
      <div style={{ minHeight:"100vh", background:BG, color:TEXT, fontFamily:"-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',system-ui,sans-serif" }}>
        <style>{`
          @keyframes spin { to { transform:rotate(360deg); } }
          * { box-sizing:border-box; margin:0; padding:0; }
          body { background:${BG}; font-family:-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',system-ui,sans-serif; }
          input:focus, select:focus, textarea:focus { outline:none; border-color:${ACCENT} !important; box-shadow:0 0 0 3px rgba(200,49,43,0.15); }
          button:hover { opacity:0.88; }
          ::-webkit-scrollbar { width:5px; height:5px; }
          ::-webkit-scrollbar-track { background:transparent; }
          ::-webkit-scrollbar-thumb { background:${BDR}; border-radius:99px; }
          ::-webkit-scrollbar-thumb:hover { background:#C0C0C0; }
          .mobile-card { background:${SURF}; border:1px solid ${BDR}; border-radius:12px; padding:12px 14px; margin-bottom:8px; }
          .mobile-row { display:flex; justify-content:space-between; align-items:center; margin-bottom:4px; }
          .mobile-label { font-size:11px; color:${TEXT2}; }
          .mobile-value { font-size:13px; color:${TEXT}; font-weight:500; }
          table { border-collapse:collapse; }
          @media (max-width:768px) { .hide-mobile { display:none !important; } }
        `}</style>

        {!authReady ? <div style={{ minHeight:"100vh" }}/> : !currentUser ? <Login/> : (
          <div style={{ display:"flex", minHeight:"100vh", flexDirection:isMobile?"column":"row" }}>

            {/* DESKTOP Sidebar */}
            {!isMobile && <div style={{ width:240, background:"#F7F7FA", borderRight:`1px solid ${BDR}`, display:"flex", flexDirection:"column", flexShrink:0, position:"sticky", top:0, height:"100vh", overflowY:"auto" }}>
              {/* Logo area */}
              <div style={{ display:"flex", alignItems:"center", gap:10, padding:"14px 16px", borderBottom:`1px solid ${BDR}` }}>
                <div style={{ width:36, height:36, flexShrink:0, borderRadius:restaurantLogo?"50%":0, overflow:"hidden", background:restaurantLogo?SURF:"transparent", border:restaurantLogo?`1px solid ${BDR}`:"none" }}>
                  <img src={restaurantLogo || "/knives-logo.png"} alt={restaurantLogo ? restaurantName : "ChefCost"} style={{ width:"100%", height:"100%", objectFit:"contain" }}/>
                </div>
                <div style={{ lineHeight:1.2, minWidth:0 }}>
                  <div style={{ fontSize:13, fontWeight:700, color:TEXT }}>ChefCost</div>
                  <div style={{ fontSize:10, color:TEXT2, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{restaurantName || "ChefCost"}</div>
                </div>
              </div>
              {/* Nav items */}
              <div style={{ padding:"8px 10px", flex:1, display:"flex", flexDirection:"column", gap:2 }}>
                {visibleNav.map(item => {
                  const active = page===item.id;
                  return (
                    <div key={item.id}
                      style={{ display:"flex", alignItems:"center", gap:12, padding:"0 12px", minHeight:40, borderRadius:10, fontSize:14, color:active?"#fff":TEXT, fontWeight:active?600:400, cursor:"pointer", background:active?ACCENT:"transparent", position:"relative", transition:"background 0.1s" }}
                      onClick={() => setPage(item.id)}>
                      <i className={`ti ${item.icon}`} style={{ fontSize:18, color:active?"#fff":ACCENT }}/>
                      {lang==="es" ? item.es : item.en}
                      {item.id==="shopping"&&pendingShopping>0&&<span style={{marginLeft:"auto",background:active?"#fff":ACCENT,color:active?ACCENT:"#fff",fontSize:9,fontWeight:700,borderRadius:99,minWidth:16,height:16,display:"flex",alignItems:"center",justifyContent:"center",padding:"0 4px"}}>{pendingShopping}</span>}
                    </div>
                  );
                })}
              </div>
              {/* User footer */}
              <div style={{ padding:"10px 14px", borderTop:`1px solid ${BDR}`, display:"flex", alignItems:"center", gap:10, cursor:"pointer" }} onClick={()=>setPage("settings")}>
                <div style={{...g.avt(ROLE_COLORS[currentUser.role]||TEXT2),...(restaurantLogo?{background:SURF,border:`1px solid ${BDR}`,overflow:"hidden"}:{})}}>{restaurantLogo?<img src={restaurantLogo} alt="" style={{width:"100%",height:"100%",objectFit:"contain"}}/>:currentUser.avatar}</div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:12, fontWeight:600, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap", color:TEXT }}>{currentUser.name}</div>
                  <span style={{ fontSize:12, color:TEXT2 }}>{({admin:{es:"Administrador",en:"Administrator"},chef:{es:"Chef",en:"Chef"},employee:{es:"Empleado",en:"Employee"}}[currentUser.role]||{es:currentUser.role,en:currentUser.role})[lang==="en"?"en":"es"]}</span>
                </div>
              </div>
            </div>}

            {/* Main content */}
            <div style={{ flex:1, display:"flex", flexDirection:"column", minWidth:0, paddingBottom:isMobile?70:0 }}>
              {/* Header */}
              <div style={{ padding:isMobile?"10px 16px":"11px 22px", borderBottom:`1px solid ${BDR}`, display:"flex", alignItems:"center", gap:12, background:"rgba(249,249,249,0.94)", backdropFilter:"saturate(180%) blur(20px)", WebkitBackdropFilter:"saturate(180%) blur(20px)", position:"sticky", top:0, zIndex:10 }}>
                {isMobile&&(
                  <div style={{ width:30, height:30, flexShrink:0, borderRadius:restaurantLogo?"50%":0, overflow:"hidden", background:restaurantLogo?SURF:"transparent", border:restaurantLogo?`1px solid ${BDR}`:"none" }}>
                    <img src={restaurantLogo || "/knives-logo.png"} alt={restaurantLogo ? restaurantName : "ChefCost"} style={{ width:"100%", height:"100%", objectFit:"contain" }}/>
                  </div>
                )}
                <span style={{ fontSize:17, fontWeight:600, color:TEXT, flex:1 }}>
                  {page==="settings" ? (lang==="es"?"Configuración":"Settings") : visibleNav.find(n=>n.id===page)?.[lang==="es"?"es":"en"] || ""}
                </span>
                <div style={{ display:"flex", alignItems:"center", gap:8 }}>
                  {page!=="settings" && (readOnly || !canEdit(page)) && canAccess(page) && (
                    <span style={{ fontSize:10, color:"#0062CC", background:"rgba(0,98,204,0.08)", padding:"3px 8px", borderRadius:4, fontWeight:600 }}>
                      <i className="ti ti-eye" style={{ marginRight:4 }}/>{lang==="en"?"Read-only":"Solo lectura"}
                    </span>
                  )}
                  {!isMobile&&<span style={{ fontSize:11, color:TEXT2 }}>
                    <i className="ti ti-calendar" style={{ fontSize:12, verticalAlign:-1, marginRight:4 }}/>{new Date().toLocaleDateString(lang==="es"?"es-ES":"en-US",{month:"long",year:"numeric"})}
                  </span>}
                  {isMobile&&<div style={{ width:32, height:32, borderRadius:"50%", background:`${ROLE_COLORS[currentUser.role]}15`, display:"flex", alignItems:"center", justifyContent:"center", fontSize:12, fontWeight:700, color:ROLE_COLORS[currentUser.role], cursor:"pointer", border:`1px solid ${ROLE_COLORS[currentUser.role]}30`, ...(restaurantLogo?{background:SURF,border:`1px solid ${BDR}`,overflow:"hidden"}:{}) }} onClick={()=>setPage("settings")}>{restaurantLogo?<img src={restaurantLogo} alt="" style={{width:"100%",height:"100%",objectFit:"contain"}}/>:currentUser.avatar}</div>}
                </div>
              </div>

              {/* Page content */}
              <div style={{ flex:1, overflowY:"auto" }}>
                {readOnly && page!=="settings" && (
                  <div role="status" style={{ margin:isMobile?"12px 16px 0":"16px 22px 0", background:WARN_BG, border:`1px solid ${WARN_BDR}`, borderRadius:12, padding:"12px 14px", display:"flex", alignItems:"center", gap:12, flexWrap:"wrap" }}>
                    <i className="ti ti-lock" aria-hidden="true" style={{ fontSize:20, color:WARN_ICO, flexShrink:0 }}/>
                    <div style={{ flex:"1 1 220px", minWidth:0 }}>
                      <div style={{ fontSize:14, fontWeight:600, color:TEXT }}>
                        {billing?.hasSub
                          ? (lang==="en"?"Your subscription has ended":"Tu suscripción terminó")
                          : (lang==="en"?"Your free trial has ended":"Tu prueba gratis terminó")}
                      </div>
                      <div style={{ fontSize:13, color:TEXT2, lineHeight:1.4 }}>
                        {currentUser.role==="admin"
                          ? (lang==="en"?"Your data is safe and you can still see it. To edit again, pick a plan.":"Tus datos están guardados y puedes verlos. Para volver a editar, elige un plan.")
                          : (lang==="en"?"Your data is safe and you can still see it. Ask your restaurant's administrator to pick a plan.":"Tus datos están guardados y puedes verlos. Pide al administrador de tu restaurante que elija un plan.")}
                      </div>
                    </div>
                    {currentUser.role==="admin" && (
                      <button style={{ ...g.btnP }} onClick={()=>{ setSettingsTab("billing"); setPage("settings"); }}>
                        {lang==="en"?"Pick a plan":"Elegir plan"}
                      </button>
                    )}
                  </div>
                )}
                {canAccess(page)||page==="settings"
                  ? PAGES[page]||null
                  : <div style={{ display:"flex", alignItems:"center", justifyContent:"center", flexDirection:"column", gap:14, color:TEXT2, padding:60 }}>
                      <i className="ti ti-lock" style={{ fontSize:48, color:"#C42B1C" }}/>
                      <div style={{ fontSize:14, fontWeight:600, color:TEXT }}>Acceso restringido</div>
                      <div style={{ fontSize:12 }}>No tienes permiso para ver este módulo.</div>
                    </div>
                }
              </div>
            </div>

            {/* Onboarding wizard — shown once for new restaurants with no ingredients (only after DB loaded) */}
            {!onboardingDone && !dbLoading && ingredients.length === 0 && (
              <Onboarding onDone={completeOnboarding}/>
            )}

            {/* MOBILE Bottom Navigation */}
            {isMobile&&<MobileBottomNav page={page} setPage={setPage} lang={lang} pendingShopping={pendingShopping}/>}

          </div>
        )}
      </div>
      </ToastProvider>
    </AppCtx.Provider>
  );
}