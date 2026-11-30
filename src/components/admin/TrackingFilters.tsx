import type {ReactNode} from 'react'
import {rpc} from '@/server/data'
export type TrackingOptions={services:string[];modes:string[]}
export const getTrackingOptions=()=>rpc<TrackingOptions>('shipment_filter_options')
export function FilterField({label,children,wide=false}:{label:string;children:ReactNode;wide?:boolean}){return <label className={`admin-filter-field${wide?' admin-filter-wide':''}`}><span>{label}</span>{children}</label>}
export function FilterOptions({name,label,value,options}:{name:string;label:string;value:string;options:string[]}){return <FilterField label={label}><select name={name} defaultValue={value}><option value="">All {label.toLowerCase()}</option>{Array.from(new Set([...options,...(value?[value]:[])])).sort().map(x=><option key={x} value={x}>{x}</option>)}</select></FilterField>}
export function FilterToolbar({children,reset}:{children:ReactNode;reset:string}){return <form className="admin-filter-toolbar" method="get"><div className="admin-filter-heading"><h3>Filters</h3><span className="mini muted">Refine the results below</span></div><div className="admin-filter-grid">{children}</div><div className="admin-filter-actions"><a className="button-outline" href={reset}>Reset filters</a><button className="button" type="submit">Apply filters</button></div></form>}
