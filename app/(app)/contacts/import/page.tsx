import ImportWizard from "@/components/ImportWizard";

export default function ImportPage() {
  return (
    <>
      <h1>Import from Excel or CSV</h1>
      <p className="sub">Upload your existing lists. Names, categories and matriculation numbers are read from the file and saved to the database.</p>
      <ImportWizard />
    </>
  );
}
