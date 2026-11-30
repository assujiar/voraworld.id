import { localeOf, type LocaleParams } from '@/lib/page'
import { pageMetadata } from '@/lib/metadata'
import TrackingClient from './tracking-client'
export async function generateMetadata({params}:LocaleParams){const locale=await localeOf(params);return pageMetadata({locale,path:'/track',title:locale==='en'?'Track & Trace | VORA':'Lacak Pengiriman | VORA',description:locale==='en'?'Check the status of your VORA shipment.':'Periksa status pengiriman VORA Anda.',noindex:true})}
export default async function TrackPage({params}:LocaleParams){return <TrackingClient locale={await localeOf(params)}/>}
