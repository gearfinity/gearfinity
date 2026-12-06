import Link from "next/link";

export default function SharedNotFound() {
  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-16 text-center" data-testid="shared-not-found">
      <h1 className="text-2xl font-medium text-white">This build is not shared any more.</h1>
      <p className="mt-3 text-white/55">The person who shared it may have stopped sharing it, or the link is mistyped.</p>
      <Link href="/assemble" className="mt-6 inline-block rounded-lg bg-[#4659BD] px-4 py-2.5 font-medium text-white hover:bg-[#5568cf]">
        Go to the build tool
      </Link>
    </main>
  );
}
