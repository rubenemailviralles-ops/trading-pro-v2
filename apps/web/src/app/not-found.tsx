import Link from "next/link";
export default function NotFound() { return <div className="px-6 py-12"><h1 className="text-xl">Nothing at this address</h1><p className="mt-2 text-ink2">It may have been deleted. <Link className="text-sel hover:underline" href="/">Go to your strategies</Link></p></div>; }
